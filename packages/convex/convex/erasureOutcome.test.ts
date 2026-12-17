/**
 * **What is erased, and when, for every path that moves an erasure clock** (Ma284). Each path below is
 * a fixed script — a withdrawal, a restore, a flag opened and closed, a decision and its undo, parking
 * after failures and the daily retry, the Post's member clocks, the old-rows clock backfill, an account
 * deletion — and after every step its trace records, for each item, its clock (as an offset from the
 * script's start), whether it is parked, and whether it is gone. The traces are inline snapshots
 * recorded on the code before Privacy's *Held back* existed, so a change to how a hold is counted that
 * moved any clock, parked anything differently or erased anything sooner or later fails here. After
 * every step the held-back rows (`erasureHolds`) are checked against the clocks too
 * (`test/heldRows`).
 *
 * A support conversation's legal hold (D458) is not on this list: support tickets are not erasable
 * content (`lib/eraseClock.ERASABLE`), have no erasure clock, and are erased by their own doors.
 */
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { heldRowDrift } from '../test/heldRows';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import * as audit from './lib/audit';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** Midday UTC, as the erasure's own tests start. */
const T0 = Date.UTC(2027, 0, 14, 12);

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

type T = ReturnType<typeof convexTest>;

async function seedUser(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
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

/**
 * The world every path starts from: an author's Post of two Reports, a comment on the second, a
 * hazard, an access alert, a request and a flag of theirs — and another skater and a moderator.
 */
async function world() {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  const t = convexTest({ schema, modules, transactionLimits: true });
  const author = await seedUser(t, 'author');
  const other = await seedUser(t, 'other');
  const mod = await seedUser(t, 'mod', 'moderator');
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const waterBodyId = await ctx.db.insert('waterBodies', {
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
    });
    const reports: Id<'reports'>[] = [];
    for (let i = 0; i < 2; i++) {
      reports.push(
        await ctx.db.insert('reports', {
          authorId: author.id,
          waterBodyId,
          point: { lat: 0.4 + i / 10, lng: 0.8 },
          skateEndTime: now,
          reportTime: now,
          source: 'native' as const,
          iceTypes: [{ type: 'black_ice' as const }],
          surfaceTags: [],
          photoIds: [],
          notes: `the inlet ${i}`,
          moderationStatus: 'visible' as const,
          hazardIdsCreated: [],
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    const postId = await ctx.db.insert('posts', {
      authorId: author.id,
      reportIds: reports,
      photoIds: [],
      title: 'Morey at dawn',
      body: 'go early',
      latestSkateEndTime: now,
      moderationStatus: 'visible',
      createdAt: now,
      updatedAt: now,
    });
    for (const id of reports) await ctx.db.patch(id, { postId });
    await ctx.db.patch(author.id, { reportCount: 2 });
    const hazardId = await ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge' as const,
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4, minLng: 0.4, maxLat: 0.6, maxLng: 0.6 },
      createdByUserId: author.id,
      description: 'north bay ridge',
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: now,
      lastConfirmedAt: now,
      confirmCount: 0,
      goneCount: 0,
      createdAt: now,
    });
    const putInId = await ctx.db.insert('putIns', {
      waterBodyId,
      coord: { lat: 0.5, lng: 0.5 },
      source: 'osm' as const,
      status: 'visible' as const,
      createdAt: now,
    });
    const alertId = await ctx.db.insert('accessAlerts', {
      targetType: 'put_in' as const,
      putInId,
      waterBodyId,
      reason: 'not_plowed' as const,
      kind: 'blocker' as const,
      createdByUserId: author.id,
      createdAt: now,
      season: 2026,
      status: 'active' as const,
      expiresAt: now + 365 * DAY,
      confirmCount: 0,
      denyCount: 0,
    });
    const requestId = await ctx.db.insert('waterBodyRequests', {
      kind: 'activate',
      status: 'open',
      requesterId: author.id,
      coord: { lat: 0.5, lng: 0.5 },
      waterBodyId,
      note: 'please add it',
      createdAt: now,
    });
    return {
      waterBodyId,
      report: reports[0] as Id<'reports'>,
      member: reports[1] as Id<'reports'>,
      postId,
      hazardId,
      alertId,
      requestId,
    };
  });
  const commentId = await author.as.mutation(api.comments.create, {
    reportId: ids.member,
    body: 'you are all wrong',
  });
  const flagId = await author.as.mutation(api.contentFlags.flag, {
    targetType: 'waterbody',
    targetId: ids.waterBodyId,
    reason: 'no_public_access',
  });
  const items = {
    report: ids.report,
    member: ids.member,
    post: ids.postId,
    comment: commentId,
    hazard: ids.hazardId,
    alert: ids.alertId,
    request: ids.requestId,
    flag: flagId,
  };
  const lines: string[] = [];
  /** Every item's clock (`+<ms>` from the start), parked, or gone — one line a step. */
  const record = async (label: string, { rowsChecked = true } = {}) => {
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const cells: string[] = [];
    for (const [name, id] of Object.entries(items)) {
      const row = (await t.run((ctx) => ctx.db.get(id as Id<'reports'>))) as {
        eraseAt?: number;
        eraseParkedAt?: number;
        eraseAttempts?: number;
      } | null;
      if (row === null) cells.push(`${name}:gone`);
      else {
        const clock = row.eraseAt === undefined ? '-' : `+${row.eraseAt - T0}`;
        const parked = row.eraseParkedAt === undefined ? '' : ' parked';
        const tries = row.eraseAttempts === undefined ? '' : ` x${row.eraseAttempts}`;
        cells.push(`${name}:${clock}${parked}${tries}`);
      }
    }
    lines.push(`${label} | ${cells.join(' ')}`);
    // And the held-back rows (Ma284) say what the clocks say, after every step of every path.
    if (rowsChecked) expect(await heldRowDrift(t), label).toEqual([]);
  };
  const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);
  /** The hourly sweep, and what it scheduled. */
  const sweep = async () => {
    const r = await t.mutation(internal.erasure.eraseDue, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const erased = Object.entries(r.erased)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ');
    return `erased {${erased}} held ${r.held} failed ${r.failed} parked ${r.parked}`;
  };
  const verdictOn = (
    targetType: 'report' | 'post' | 'comment' | 'hazard',
    targetId: string,
    status: 'visible' | 'hidden' | 'removed',
  ) =>
    mod.as.mutation(api.moderation.setModerationStatus, {
      targetType,
      targetId,
      status,
      reason: `${status} it`,
    });
  /** The moderator's newest action on a target, undone. */
  const undoNewest = async (targetType: string, targetId: string) => {
    const row = await t.run((ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) =>
          q.eq('targetType', targetType as 'report').eq('targetId', targetId),
        )
        .order('desc')
        .first(),
    );
    if (row === null) throw new Error('nothing to undo');
    await mod.as.mutation(api.undo.run, { actionId: row._id, reason: 'undo' });
  };
  return { t, author, other, mod, items, lines, record, advance, sweep, verdictOn, undoNewest };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('what is erased, and when, on every path that moves a clock', () => {
  test('withdrawn by their authors, nothing holding them: each erased 30 days on', async () => {
    const w = await world();
    const { items } = w;
    await w.record('start');
    await w.author.as.mutation(api.comments.remove, { commentId: items.comment });
    w.advance(HOUR);
    await w.author.as.mutation(api.reports.remove, { reportId: items.report });
    w.advance(HOUR);
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: items.hazard });
    await w.author.as.mutation(api.accessAlerts.retract, { accessAlertId: items.alert });
    w.advance(HOUR);
    await w.author.as.mutation(api.corpusRequests.retract, { requestId: items.request });
    await w.author.as.mutation(api.contentFlags.retract, { flagId: items.flag });
    await w.record('withdrawn');
    w.advance(HOUR);
    await w.author.as.mutation(api.posts.remove, { postId: items.post });
    await w.record('post deleted');
    w.advance(29 * DAY);
    w.lines.push(await w.sweep());
    await w.record('29 days');
    w.advance(DAY);
    w.lines.push(await w.sweep());
    await w.record('30 days');
    w.advance(5 * HOUR);
    w.lines.push(await w.sweep());
    await w.record('then the post');
    w.advance(HOUR);
    w.lines.push(await w.sweep());
    await w.record('next run');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "start | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "withdrawn | report:+2595600000 member:- post:- comment:+2592000001 hazard:+2599200000 alert:+2599200000 request:+2602800000 flag:+2602800000",
        "post deleted | report:+2595600000 member:+2606400000 post:- comment:+2592000001 hazard:+2599200000 alert:+2599200000 request:+2602800000 flag:+2602800000",
        "erased {} held 0 failed 0 parked 0",
        "29 days | report:+2595600000 member:+2606400000 post:- comment:+2592000001 hazard:+2599200000 alert:+2599200000 request:+2602800000 flag:+2602800000",
        "erased {comment 1, hazard 1, report 2} held 0 failed 0 parked 0",
        "30 days | report:gone member:gone post:+2606400001 comment:gone hazard:gone alert:gone request:gone flag:gone",
        "erased {post 1} held 0 failed 0 parked 0",
        "then the post | report:gone member:gone post:gone comment:gone hazard:gone alert:gone request:gone flag:gone",
        "erased {} held 0 failed 0 parked 0",
        "next run | report:gone member:gone post:gone comment:gone hazard:gone alert:gone request:gone flag:gone",
      ]
    `);
  }, 120_000);

  test('a flag opened, then closed or taken back: held while open, then its 30 days', async () => {
    const w = await world();
    const { items } = w;
    const onComment = await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'comment',
      targetId: items.comment,
      reason: 'harassment',
    });
    const onHazard = await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'hazard',
      targetId: items.hazard,
      reason: 'spam',
    });
    await w.author.as.mutation(api.comments.remove, { commentId: items.comment });
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: items.hazard });
    await w.record('withdrawn under open flags');
    w.advance(3 * DAY);
    await w.mod.as.mutation(api.moderation.resolveFlag, {
      flagId: onComment,
      resolution: 'dismissed',
      reason: 'not harassment',
    });
    await w.record('comment flag dismissed');
    w.advance(40 * DAY);
    w.lines.push(await w.sweep());
    await w.record('40 days on');
    await w.other.as.mutation(api.contentFlags.retract, { flagId: onHazard });
    await w.record('hazard flag retracted');
    w.lines.push(await w.sweep());
    await w.record('swept');
    const late = await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: items.report,
      reason: 'spam',
    });
    await w.author.as.mutation(api.reports.remove, { reportId: items.report });
    await w.record('report withdrawn under a flag');
    await w.mod.as.mutation(api.moderation.resolveFlag, {
      flagId: late,
      resolution: 'actioned',
      reason: 'it was spam',
    });
    await w.record('flag actioned');
    w.advance(31 * DAY);
    w.lines.push(await w.sweep());
    await w.record('31 days on');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "withdrawn under open flags | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "comment flag dismissed | report:- member:- post:- comment:+2592000001 hazard:- alert:- request:- flag:-",
        "erased {comment 1} held 0 failed 0 parked 0",
        "40 days on | report:- member:- post:- comment:gone hazard:- alert:- request:- flag:-",
        "hazard flag retracted | report:- member:- post:- comment:gone hazard:+3715200001 alert:- request:- flag:-",
        "erased {hazard 1} held 0 failed 0 parked 0",
        "swept | report:- member:- post:- comment:gone hazard:gone alert:- request:- flag:-",
        "report withdrawn under a flag | report:- member:- post:- comment:gone hazard:gone alert:- request:- flag:-",
        "flag actioned | report:+6307200002 member:- post:- comment:gone hazard:gone alert:- request:- flag:-",
        "erased {contentFlag 1, report 1} held 0 failed 0 parked 0",
        "31 days on | report:gone member:- post:- comment:gone hazard:gone alert:- request:- flag:-",
      ]
    `);
  }, 120_000);

  test('a decision holds it; restore, overturn and undo let it go', async () => {
    const w = await world();
    const { items } = w;
    // An undo or a restore is refused once its author has deleted the item, so they come first.
    await w.verdictOn('report', items.member, 'removed');
    await w.record('member removed');
    await w.verdictOn('report', items.member, 'visible');
    await w.record('member restored');
    await w.verdictOn('comment', items.comment, 'hidden');
    await w.record('comment decided');
    await w.undoNewest('comment', items.comment);
    await w.record('comment decision undone');
    await w.author.as.mutation(api.comments.remove, { commentId: items.comment });
    await w.author.as.mutation(api.reports.remove, { reportId: items.report });
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: items.hazard });
    await w.record('withdrawn');
    w.advance(HOUR);
    await w.verdictOn('report', items.report, 'removed');
    await w.verdictOn('hazard', items.hazard, 'hidden');
    await w.record('decided');
    w.advance(45 * DAY);
    w.lines.push(await w.sweep());
    await w.record('45 days on');
    // A restore is refused on what its author deleted: the report's decision is overturned instead.
    await w.mod.as.mutation(api.moderation.overturnVerdict, {
      targetType: 'report',
      targetId: items.report,
      reason: 'on appeal',
    });
    await w.record('report overturned');
    await w.mod.as.mutation(api.moderation.overturnVerdict, {
      targetType: 'hazard',
      targetId: items.hazard,
      reason: 'on appeal',
    });
    await w.record('hazard overturned');
    w.lines.push(await w.sweep());
    await w.record('swept');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "member removed | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "member restored | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "comment decided | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "comment decision undone | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "withdrawn | report:+2592000001 member:- post:- comment:+2592000001 hazard:+2592000001 alert:- request:- flag:-",
        "decided | report:- member:- post:- comment:+2592000001 hazard:- alert:- request:- flag:-",
        "erased {comment 1} held 0 failed 0 parked 0",
        "45 days on | report:- member:- post:- comment:gone hazard:- alert:- request:- flag:-",
        "report overturned | report:+3891600001 member:- post:- comment:gone hazard:- alert:- request:- flag:-",
        "hazard overturned | report:+3891600001 member:- post:- comment:gone hazard:+3891600001 alert:- request:- flag:-",
        "erased {hazard 1, report 1} held 0 failed 0 parked 0",
        "swept | report:gone member:- post:- comment:gone hazard:gone alert:- request:- flag:-",
      ]
    `);
  }, 120_000);

  test('a decision on the Post holds its Reports; the Post waits for them', async () => {
    const w = await world();
    const { items } = w;
    await w.verdictOn('post', items.post, 'hidden');
    await w.author.as.mutation(api.posts.remove, { postId: items.post });
    await w.record('post decided, then deleted');
    w.advance(40 * DAY);
    w.lines.push(await w.sweep());
    await w.record('40 days on');
    await w.mod.as.mutation(api.moderation.overturnVerdict, {
      targetType: 'post',
      targetId: items.post,
      reason: 'on appeal',
    });
    await w.record('post decision overturned');
    w.lines.push(await w.sweep());
    await w.record('swept');
    w.advance(HOUR);
    w.lines.push(await w.sweep());
    await w.record('next run');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "post decided, then deleted | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "erased {} held 0 failed 0 parked 0",
        "40 days on | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "post decision overturned | report:+3456000002 member:+3456000002 post:- comment:- hazard:- alert:- request:- flag:-",
        "erased {report 2} held 0 failed 0 parked 0",
        "swept | report:gone member:gone post:+3456000004 comment:- hazard:- alert:- request:- flag:-",
        "erased {post 1} held 0 failed 0 parked 0",
        "next run | report:gone member:gone post:gone comment:- hazard:- alert:- request:- flag:-",
      ]
    `);
  }, 120_000);

  test('a moderator retracts an alert and puts it back: never a withdrawal, never a clock', async () => {
    const w = await world();
    const { items } = w;
    await w.mod.as.mutation(api.accessAlerts.retract, {
      accessAlertId: items.alert,
      reason: 'not true',
    });
    await w.record('retracted by a moderator');
    await w.undoNewest('accessAlert', items.alert);
    await w.record('put back');
    await w.author.as.mutation(api.accessAlerts.retract, { accessAlertId: items.alert });
    await w.record('retracted by its author');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "retracted by a moderator | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "put back | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "retracted by its author | report:- member:- post:- comment:- hazard:- alert:+2592000001 request:- flag:-",
      ]
    `);
  }, 120_000);

  test('parked after three failures, off the clock while parked, then freed', async () => {
    const w = await world();
    const { items } = w;
    const real = audit.writeAudit;
    vi.spyOn(audit, 'writeAudit').mockImplementation(async (ctx, entry) => {
      if (entry.action === 'erase' && entry.targetId === items.comment) throw new Error('poison');
      return real(ctx, entry);
    });
    await w.author.as.mutation(api.comments.remove, { commentId: items.comment });
    await w.author.as.mutation(api.hazardWithdrawal.withdraw, { hazardId: items.hazard });
    w.advance(31 * DAY);
    for (let run = 0; run < 3; run++) {
      w.lines.push(await w.sweep());
      await w.record(`run ${run + 1}`);
      w.advance(HOUR);
    }
    const flag = await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'comment',
      targetId: items.comment,
      reason: 'harassment',
    });
    await w.record('flagged while parked');
    await w.t.mutation(internal.erasure.retryParkedDaily, {});
    await w.record('daily retry, held');
    await w.mod.as.mutation(api.moderation.resolveFlag, {
      flagId: flag,
      resolution: 'dismissed',
      reason: 'no',
    });
    await w.record('flag dismissed while parked');
    await w.t.mutation(internal.erasure.retryParkedDaily, {});
    await w.record('daily retry fails again');
    await w.t.mutation(internal.erasure.retryParked, {});
    await w.record('released by hand');
    vi.mocked(audit.writeAudit).mockRestore();
    w.lines.push(await w.sweep());
    await w.record('swept');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "erased {} held 0 failed 1 parked 0",
        "run 1 | report:- member:- post:- comment:+2678400001 x1 hazard:gone alert:- request:- flag:-",
        "erased {} held 0 failed 1 parked 0",
        "run 2 | report:- member:- post:- comment:+2682000002 x2 hazard:gone alert:- request:- flag:-",
        "erased {} held 0 failed 1 parked 1",
        "run 3 | report:- member:- post:- comment:- parked x3 hazard:gone alert:- request:- flag:-",
        "flagged while parked | report:- member:- post:- comment:- parked x3 hazard:gone alert:- request:- flag:-",
        "daily retry, held | report:- member:- post:- comment:- parked x3 hazard:gone alert:- request:- flag:-",
        "flag dismissed while parked | report:- member:- post:- comment:- parked x3 hazard:gone alert:- request:- flag:-",
        "daily retry fails again | report:- member:- post:- comment:- parked x4 hazard:gone alert:- request:- flag:-",
        "released by hand | report:- member:- post:- comment:+2689200005 hazard:gone alert:- request:- flag:-",
        "erased {comment 1} held 0 failed 0 parked 0",
        "swept | report:- member:- post:- comment:gone hazard:gone alert:- request:- flag:-",
      ]
    `);
  }, 120_000);

  test('a parked item freed while a flag holds it waits for the flag', async () => {
    const w = await world();
    const { items } = w;
    const real = audit.writeAudit;
    vi.spyOn(audit, 'writeAudit').mockImplementation(async (ctx, entry) => {
      if (entry.action === 'erase' && entry.targetId === items.report) throw new Error('poison');
      return real(ctx, entry);
    });
    await w.author.as.mutation(api.reports.remove, { reportId: items.report });
    w.advance(31 * DAY);
    for (let run = 0; run < 3; run++) {
      w.lines.push(await w.sweep());
      w.advance(HOUR);
    }
    await w.record('parked');
    const flag = await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'report',
      targetId: items.report,
      reason: 'spam',
    });
    await w.t.mutation(internal.erasure.retryParked, {});
    await w.record('released under a flag');
    vi.mocked(audit.writeAudit).mockRestore();
    w.lines.push(await w.sweep());
    await w.mod.as.mutation(api.moderation.resolveFlag, {
      flagId: flag,
      resolution: 'dismissed',
      reason: 'no',
    });
    await w.record('flag dismissed');
    w.lines.push(await w.sweep());
    await w.record('swept');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "erased {} held 0 failed 1 parked 0",
        "erased {} held 0 failed 1 parked 0",
        "erased {} held 0 failed 1 parked 1",
        "parked | report:- parked x3 member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "released under a flag | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "erased {} held 0 failed 0 parked 0",
        "flag dismissed | report:+2689200005 member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "erased {report 1} held 0 failed 0 parked 0",
        "swept | report:gone member:- post:- comment:- hazard:- alert:- request:- flag:-",
      ]
    `);
  }, 120_000);

  test('rows withdrawn before the clock existed get theirs from the backfill', async () => {
    const w = await world();
    const { items } = w;
    await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'hazard',
      targetId: items.hazard,
      reason: 'spam',
    });
    await w.t.run(async (ctx) => {
      await ctx.db.patch(items.comment, { moderationStatus: 'removed', authorDeletedAt: T0 });
      await ctx.db.patch(items.hazard, { moderationStatus: 'removed', authorDeletedAt: T0 });
    });
    // Written behind the writers' backs, as the old stamp backfill wrote them: no clock and no
    // held-back row, until the clock backfill gives them both.
    await w.record('stamped, no clock', { rowsChecked: false });
    w.advance(DAY);
    await w.t.mutation(internal.erasure.backfillClocks, { pageSize: 1 });
    await w.record('backfilled');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "stamped, no clock | report:- member:- post:- comment:- hazard:- alert:- request:- flag:-",
        "backfilled | report:- member:- post:- comment:+2592000000 hazard:- alert:- request:- flag:-",
      ]
    `);
  }, 120_000);

  test('an account deletion leaves every clock as it was', async () => {
    const w = await world();
    const { items } = w;
    await w.other.as.mutation(api.contentFlags.flag, {
      targetType: 'comment',
      targetId: items.comment,
      reason: 'harassment',
    });
    await w.author.as.mutation(api.comments.remove, { commentId: items.comment });
    await w.author.as.mutation(api.reports.remove, { reportId: items.report });
    await w.author.as.mutation(api.accessAlerts.retract, { accessAlertId: items.alert });
    await w.record('withdrawn, one held');
    w.advance(HOUR);
    await w.author.as.mutation(api.accountDeletion.requestDeletion, {});
    await w.record('deletion requested');
    await w.t.mutation(internal.accountDeletion.finalizeNow, { userId: w.author.id });
    await w.record('finalized');
    w.advance(31 * DAY);
    w.lines.push(await w.sweep());
    await w.record('31 days on');
    expect(w.lines).toMatchInlineSnapshot(`
      [
        "withdrawn, one held | report:+2592000001 member:- post:- comment:- hazard:- alert:+2592000001 request:- flag:-",
        "deletion requested | report:+2592000001 member:- post:- comment:- hazard:- alert:+2592000001 request:- flag:-",
        "finalized | report:+2592000001 member:- post:- comment:- hazard:- alert:+2592000001 request:- flag:-",
        "erased {accessAlert 1, report 1} held 0 failed 0 parked 0",
        "31 days on | report:gone member:- post:- comment:- hazard:- alert:gone request:- flag:-",
      ]
    `);
  }, 120_000);
});
