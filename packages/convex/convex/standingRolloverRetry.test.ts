/**
 * **The daily retry's lakes on the going-dormant list** (Ma252): a body the July walk could not decide
 * is retried daily; once the season's newest July run has closed, one the retry makes dormant is
 * appended to that run's list as a page of its own and the run's counts move with it — listed once,
 * readable a page at a time. While the run still walks nothing is decided and nothing is lost; a
 * restart (D418) lists it again under its own run, once; a body the retry keeps active leaves
 * `failed` for `retained`; with no July run it is decided and nothing else is written.
 */

import { dormantKeepUntil, STANDING_STALE_MS } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import * as libStanding from './lib/standing';
import schema from './schema';
import { DEAD_WALK_ERRORS, retriedCounts, rolloverCampaignId } from './standing';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

/** A July inside its own window, as the real pass runs. */
const JULY = 2027;
const T0 = Date.UTC(JULY, 6, 2, 3, 5);
const DAY = 86_400_000;

const POLYGON: Polygon = {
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
};

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** An active body nothing keeps: the rollover makes it dormant. */
function seedBody(t: T, name: string, areaSqM: number): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: POLYGON,
      bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
      centroid: { lat: 0.5, lng: 0.5 },
      dedupStatus: 'clean' as const,
      states: ['VT'],
      createdAt: Date.now(),
      surfaceAreaSqM: areaSqM,
    }),
  );
}

async function seedPerson(t: T, subject: string, role: 'member' | 'admin') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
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
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const runsOf = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('importRuns').collect()).filter((r) => r.kind === 'standing_rollover'),
  );

const pagesOf = (t: T, runId: Id<'importRuns'>) =>
  t.run(async (ctx) =>
    (await ctx.db.query('rolloverDormantPages').collect())
      .filter((p) => p.runId === runId)
      .sort((a, b) => a.page - b.page),
  );

const listed = async (t: T, runId: Id<'importRuns'>) =>
  (await pagesOf(t, runId)).flatMap((p) => p.entries.map((e) => e.waterBodyId as string)).sort();

const countsOf = (run: Doc<'importRuns'> | null | undefined) =>
  Object.fromEntries((run?.counts ?? []).map((c) => [c.name, c.value]));

const failures = (t: T) => t.run((ctx) => ctx.db.query('jobFailures').collect());

const retry = (t: T) => t.mutation(internal.recurringJobs.retryParkedDaily, {});

const isDormant = async (t: T, id: Id<'waterBodies'>) =>
  (await t.run((ctx) => ctx.db.get(id)))?.dormant?.reason === 'inactive';

/**
 * The July pass over two idle bodies and one whose demotion throws: the walk makes two dormant, lists
 * them on page 0 and leaves the poison active, `failed`, recorded for the daily retry. The poison
 * heals once the walk is done (the spy restored).
 */
async function walkWithPoison(t: T) {
  const a = await seedBody(t, 'Idle A', 5_000);
  const b = await seedBody(t, 'Idle B', 9_000);
  const poison = await seedBody(t, 'Pond P', 70_000);
  const real = libStanding.demoteBody;
  const spy = vi.spyOn(libStanding, 'demoteBody').mockImplementation(async (ctx, body, d, o) => {
    if (body._id === poison) throw new Error('poison');
    return real(ctx, body, d, o);
  });
  await t.action(internal.standing.runStandingRollover, { season: JULY, apply: true });
  spy.mockRestore();
  const [run] = await runsOf(t);
  if (!run) throw new Error('no run');
  expect(countsOf(run)).toMatchObject({
    active: 3,
    demoted: 2,
    retained: 0,
    failed: 1,
    dormantPages: 1,
  });
  return { a, b, poison, run };
}

describe('a closed run: the retry lists what it makes dormant (Ma252)', () => {
  test('once, on a page of its own after the last, the counts moved and the page readable', async () => {
    const t = harness();
    const { a, b, poison, run } = await walkWithPoison(t);
    expect(run.status).toBe('succeeded');

    vi.setSystemTime(T0 + DAY);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await isDormant(t, poison)).toBe(true);
    expect(await failures(t)).toEqual([]);

    const pages = await pagesOf(t, run._id);
    expect(pages.map((p) => [p.page, p.entries.map((e) => e.waterBodyId)])).toEqual([
      [0, expect.arrayContaining([a, b])],
      [1, [poison]],
    ]);
    expect(pages[1]).toMatchObject({ season: JULY, applied: true });
    expect(pages[1]?.entries[0]).toMatchObject({ name: 'Pond P', states: ['VT'], areaSqM: 70_000 });
    const after = await t.run((ctx) => ctx.db.get(run._id));
    // Left `failed` for `demoted`; the active count is the same bodies; one page more.
    expect(countsOf(after)).toMatchObject({
      active: 3,
      demoted: 3,
      retained: 0,
      failed: 0,
      dormantPages: 2,
    });
    // The run closed as it was: its status, its times.
    expect(after).toMatchObject({
      status: 'succeeded',
      finishedAt: run.finishedAt,
      progressAt: run.progressAt,
    });

    // The page reads it a page at a time, as the season's detail does.
    const admin = await seedPerson(t, 'admin', 'admin');
    const read = await admin.as.query(api.machineryRollovers.dormantPage, {
      runId: run._id,
      page: 1,
    });
    expect(read).toMatchObject({ page: 1, pages: 2 });
    expect(read?.entries.map((e) => e.name)).toEqual(['Pond P']);
    // The season's tile reads the moved counts: nothing left as couldn't decide.
    const { seasons } = await admin.as.query(api.machineryRollovers.seasons, { season: JULY });
    const standing = seasons.find((s) => s.season === JULY)?.standing;
    expect(standing).toMatchObject({ runId: run._id, dormantPages: 2 });
    expect(standing?.counts).toMatchObject({ active: 3, dormant: 3, retained: 0, failed: 0 });

    // A later day has nothing left to retry: the lake is listed once.
    vi.setSystemTime(T0 + 2 * DAY);
    expect(await retry(t)).toMatchObject({ freed: 0, failed: 0, more: false });
    expect(await listed(t, run._id)).toEqual([a, b, poison].map(String).sort());
  });

  test('a body that heals but is kept active leaves `failed` for `retained`, and no page is written', async () => {
    const t = harness();
    const { poison, run } = await walkWithPoison(t);
    const skater = await seedPerson(t, 'skater', 'member');
    await t.run((ctx) =>
      ctx.db.insert('waterBodyFavorites', {
        userId: skater.id,
        waterBodyId: poison,
        createdAt: Date.now(),
      } as unknown as Doc<'waterBodyFavorites'>),
    );
    vi.setSystemTime(T0 + DAY);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await isDormant(t, poison)).toBe(false);
    expect(await failures(t)).toEqual([]);
    expect((await pagesOf(t, run._id)).map((p) => p.page)).toEqual([0]);
    expect(countsOf(await t.run((ctx) => ctx.db.get(run._id)))).toMatchObject({
      active: 3,
      demoted: 2,
      retained: 1,
      'retainedBy.favorited': 1,
      failed: 0,
      dormantPages: 1,
    });
  });

  test('a retry that fails again changes nothing on the run', async () => {
    const t = harness();
    const { poison, run } = await walkWithPoison(t);
    vi.spyOn(libStanding, 'demoteBody').mockRejectedValue(new Error('still poison'));
    vi.setSystemTime(T0 + DAY);
    expect(await retry(t)).toMatchObject({ freed: 0, failed: 1, more: false });
    expect(await isDormant(t, poison)).toBe(false);
    expect(await failures(t)).toMatchObject([{ key: poison, attempts: 2 }]);
    const after = await t.run((ctx) => ctx.db.get(run._id));
    expect(after?.counts).toEqual(run.counts);
    expect((await pagesOf(t, run._id)).map((p) => p.page)).toEqual([0]);
  });
});

describe('while the run still walks (Ma252)', () => {
  test('nothing is decided and nothing lost: the lake waits, and is listed once the run closes', async () => {
    const t = harness();
    const { poison, run } = await walkWithPoison(t);
    // Still walking: its last beat a moment ago.
    await t.run((ctx) =>
      ctx.db.patch(run._id, { status: 'running', finishedAt: undefined, progressAt: T0 + DAY }),
    );
    const before = await failures(t);
    vi.setSystemTime(T0 + DAY + 1);
    expect(await retry(t)).toMatchObject({ freed: 0, failed: 0, more: false });
    expect(await isDormant(t, poison)).toBe(false);
    // The failure row exactly as it was: not re-stamped, not cleared, not parked.
    expect(await failures(t)).toEqual(before);
    expect((await t.run((ctx) => ctx.db.get(run._id)))?.counts).toEqual(run.counts);
    expect((await pagesOf(t, run._id)).map((p) => p.page)).toEqual([0]);

    // Closed (here, finished): the next day's retry decides it and lists it.
    await t.run((ctx) => ctx.db.patch(run._id, { status: 'succeeded', finishedAt: T0 + DAY }));
    vi.setSystemTime(T0 + 2 * DAY);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await isDormant(t, poison)).toBe(true);
    const pages = await pagesOf(t, run._id);
    expect(pages.map((p) => p.page)).toEqual([0, 1]);
    expect(pages[1]?.entries.map((e) => e.waterBodyId)).toEqual([poison]);
  });
});

describe('a restart (D418) after the retry listed it', () => {
  test('the next try carries it onto its own list once; each run lists it once', async () => {
    const t = harness();
    const { a, b, poison, run: first } = await walkWithPoison(t);
    // The first try failed: inside the window, the next daily check starts the pass again.
    await t.run((ctx) => ctx.db.patch(first._id, { status: 'failed', error: 'boom' }));
    vi.setSystemTime(T0 + DAY);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await listed(t, first._id)).toEqual([a, b, poison].map(String).sort());

    vi.setSystemTime(T0 + DAY + 60_000);
    expect(await t.mutation(internal.standing.maybeRunStandingRollover, {})).toMatchObject({
      ran: true,
      season: JULY,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const second = (await runsOf(t)).find((r) => r._id !== first._id);
    if (!second) throw new Error('no second try');
    expect(second.status).toBe('succeeded');
    const entries = await listed(t, second._id);
    expect(entries).toEqual([a, b, poison].map(String).sort());
    expect(new Set(entries).size).toBe(entries.length);
    expect(countsOf(second)).toMatchObject({ demoted: 3, carried: 3, failed: 0 });
    // The first try's list is as the retry left it.
    expect(await listed(t, first._id)).toEqual([a, b, poison].map(String).sort());
  }, 120_000);
});

describe('runs the walk did not leave whole', () => {
  /** A closed July run written by hand: its counts as given, started at T0, `over` on top. */
  async function closedRun(
    t: T,
    counts: Record<string, number>,
    over: Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>> = {},
  ) {
    return await t.run((ctx) =>
      ctx.db.insert('importRuns', {
        kind: 'standing_rollover',
        label: `standing rollover into ${JULY}`,
        campaignId: rolloverCampaignId(JULY, true),
        deployment: 'test',
        isProd: false,
        status: 'failed',
        startedAt: T0,
        progressAt: T0 + 1,
        finishedAt: T0 + 1,
        counts: Object.entries(counts).map(([name, value]) => ({ name, value })),
        stages: [],
        failures: [],
        failuresTotal: 0,
        ...over,
      }),
    );
  }

  const COUNTS = { active: 2, demoted: 1, retained: 0, failed: 1, dormantPages: 1 };

  test('a walk still running but silent past the stale bound is dead: the retry lists on it', async () => {
    const t = harness();
    const body = await seedBody(t, 'Behind a dead walk', 5);
    await failing(t, body, T0 + 10);
    const runId = await closedRun(t, COUNTS, {
      status: 'running',
      finishedAt: undefined,
      progressAt: T0 + 10,
    });
    // Inside the bound it may still write: the lake waits.
    vi.setSystemTime(T0 + 10 + STANDING_STALE_MS - 1);
    expect(await retry(t)).toMatchObject({ freed: 0, failed: 0, more: false });
    expect(await isDormant(t, body)).toBe(false);
    // Past it, nothing can: decided and listed, its keep counted from now (no finish yet).
    vi.setSystemTime(T0 + 10 + STANDING_STALE_MS);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    const pages = await pagesOf(t, runId);
    expect(pages.map((p) => p.page)).toEqual([1]);
    expect(pages[0]?.keepUntil).toBe(dormantKeepUntil(true, T0 + 10 + STANDING_STALE_MS));
    const after = await t.run((ctx) => ctx.db.get(runId));
    expect(countsOf(after)).toMatchObject({ demoted: 2, failed: 0, dormantPages: 2 });
    // Closed first, as the daily check would: a continuation held past the bound stops at its start.
    expect(after).toMatchObject({
      status: 'failed',
      finishedAt: T0 + 10 + STANDING_STALE_MS,
      error: DEAD_WALK_ERRORS.restartPending,
    });
    expect(await t.query(internal.standing.walkIsOpen, { runId })).toBe(false);
  });

  test.each([
    ['after the window', Date.UTC(JULY, 7, 1)],
    ['on its last day, after the last check', Date.UTC(JULY, 6, 14, 3, 6)],
  ])('a dead walk closed %s says it waits for next July', async (_, at) => {
    const t = harness();
    const body = await seedBody(t, 'After the window', 9);
    await failing(t, body, T0 + 10);
    const runId = await closedRun(t, COUNTS, {
      status: 'running',
      finishedAt: undefined,
      progressAt: T0 + 10,
    });
    vi.setSystemTime(at);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await t.run((ctx) => ctx.db.get(runId))).toMatchObject({
      status: 'failed',
      error: DEAD_WALK_ERRORS.afterWindow,
    });
  });

  test('a run marked failed by hand waits while its walk may still write, until its loader closes it', async () => {
    const t = harness();
    const body = await seedBody(t, 'Behind a mark', 6);
    await failing(t, body, T0 + 10);
    const admin = await seedPerson(t, 'admin', 'admin');
    const actionId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: admin.id,
        action: 'mark_run_failed',
        targetType: 'importRun',
        targetId: 'x',
        reason: 'stuck',
        createdAt: T0,
      }),
    );
    const runId = await closedRun(t, COUNTS, {
      progressAt: T0 + 20,
      markedFailed: { byUserId: admin.id, at: T0 + 30, reason: 'stuck', actionId },
    });
    vi.setSystemTime(T0 + 60_000);
    expect(await retry(t)).toMatchObject({ freed: 0, failed: 0, more: false });
    expect(await isDormant(t, body)).toBe(false);
    // The loader's own close came in: the walk writes no more.
    await t.run((ctx) =>
      ctx.db.patch(runId, { loaderFinish: { status: 'failed', at: T0 + 40_000 } }),
    );
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect((await pagesOf(t, runId)).map((p) => p.page)).toEqual([1]);
  });

  test('a run that keeps no list (from before the list): no page of one lake, only its counts', async () => {
    const t = harness();
    const body = await seedBody(t, 'Old run', 7);
    await failing(t, body, T0 + 10);
    const runId = await closedRun(t, { active: 9, demoted: 6, retained: 2, failed: 1 });
    vi.setSystemTime(T0 + DAY);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await isDormant(t, body)).toBe(true);
    expect(await pagesOf(t, runId)).toEqual([]);
    const counts = countsOf(await t.run((ctx) => ctx.db.get(runId)));
    expect(counts).toEqual({ active: 9, demoted: 7, retained: 2, failed: 0 });
  });

  test('a page the retry appends is kept as long as the run’s own: from its finish', async () => {
    const t = harness();
    const body = await seedBody(t, 'Late in the year', 8);
    await failing(t, body, T0 + 10);
    const runId = await closedRun(t, COUNTS, { finishedAt: T0 + 5 * DAY });
    vi.setSystemTime(T0 + 150 * DAY);
    await retry(t);
    const [kept] = await pagesOf(t, runId);
    expect(kept).toMatchObject({ page: 1, writtenAt: T0 + 150 * DAY });
    expect(kept?.keepUntil).toBe(dormantKeepUntil(true, T0 + 5 * DAY));
  });

  async function failing(t: T, key: Id<'waterBodies'>, at: number) {
    await t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'standingRollover',
        key,
        scope: String(JULY),
        attempts: 1,
        errorClass: 'Error',
        firstFailedAt: at,
        lastFailedAt: at,
      }),
    );
  }

  async function page(t: T, runId: Id<'importRuns'>, n: number, body: Id<'waterBodies'>) {
    await t.run((ctx) =>
      ctx.db.insert('rolloverDormantPages', {
        runId,
        season: JULY,
        applied: true,
        page: n,
        entries: [
          {
            waterBodyId: body,
            name: 'Kept',
            states: [],
            areaSqM: null,
            completeHave: null,
            completeOf: null,
          },
        ],
        writtenAt: T0,
        keepUntil: T0 + 400 * DAY,
      }),
    );
  }

  test('a page a killed walk kept past its last beat: the retry numbers its page after it', async () => {
    const t = harness();
    const other = await seedBody(t, 'Other', 1);
    const body = await seedBody(t, 'Late', 2);
    await failing(t, body, T0 + 10);
    // Its last beat said one page; it had kept two before it died.
    const runId = await closedRun(t, {
      active: 4,
      demoted: 2,
      retained: 1,
      failed: 1,
      dormantPages: 1,
    });
    await page(t, runId, 0, other);
    await page(t, runId, 1, other);
    vi.setSystemTime(T0 + DAY);
    await retry(t);
    expect((await pagesOf(t, runId)).map((p) => [p.page, p.entries[0]?.waterBodyId])).toEqual([
      [0, other],
      [1, other],
      [2, body],
    ]);
    expect(countsOf(await t.run((ctx) => ctx.db.get(runId)))).toMatchObject({
      active: 4,
      demoted: 3,
      failed: 0,
      dormantPages: 3,
    });
  });

  test('a body that failed before the newest try began: listed and counted demoted, its failed left', async () => {
    const t = harness();
    const body = await seedBody(t, 'Earlier', 3);
    // It failed in an earlier try; the newest started later and died before it reached the body.
    await failing(t, body, T0 - DAY);
    const runId = await closedRun(t, {
      active: 2,
      demoted: 1,
      retained: 0,
      failed: 1,
      dormantPages: 1,
    });
    vi.setSystemTime(T0 + DAY);
    await retry(t);
    expect(await isDormant(t, body)).toBe(true);
    expect((await pagesOf(t, runId)).map((p) => p.page)).toEqual([1]);
    expect(countsOf(await t.run((ctx) => ctx.db.get(runId)))).toMatchObject({
      active: 3,
      demoted: 2,
      failed: 1,
      dormantPages: 2,
    });
  });

  test('no July run for the season: decided, and nothing else written', async () => {
    const t = harness();
    const body = await seedBody(t, 'Alone', 4);
    await failing(t, body, T0 - DAY);
    expect(await retry(t)).toMatchObject({ freed: 1, failed: 0, more: false });
    expect(await isDormant(t, body)).toBe(true);
    expect(await failures(t)).toEqual([]);
    expect(await runsOf(t)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('rolloverDormantPages').collect())).toEqual([]);
  });
});

describe('retriedCounts', () => {
  const base = [
    { name: 'active', value: 5 },
    { name: 'demoted', value: 2 },
    { name: 'retained', value: 1 },
    { name: 'failed', value: 2 },
    { name: 'dormantPages', value: 1 },
  ];
  const by = (counts: { name: string; value: number }[] | null) =>
    counts === null ? null : Object.fromEntries(counts.map((c) => [c.name, c.value]));

  test('no longer active, or gone: counted, it leaves `failed` and `active`', () => {
    for (const verdict of ['notActive', 'gone']) {
      expect(by(retriedCounts(base, { verdict, counted: true, page: null }))).toEqual({
        active: 4,
        demoted: 2,
        retained: 1,
        failed: 1,
        dormantPages: 1,
      });
    }
  });

  test('not counted, a verdict that lists nothing changes nothing', () => {
    for (const verdict of ['notActive', 'gone', 'retained:curated']) {
      expect(retriedCounts(base, { verdict, counted: false, page: null })).toBeNull();
    }
  });

  test('`failed` never goes below zero, and a count the run never wrote stays unwritten', () => {
    const none = [{ name: 'failed', value: 0 }];
    expect(retriedCounts(none, { verdict: 'gone', counted: true, page: null })).toBeNull();
    expect(by(retriedCounts([], { verdict: 'demoted', counted: true, page: 0 }))).toEqual({
      demoted: 1,
      dormantPages: 1,
    });
    expect(
      by(
        retriedCounts([{ name: 'failed', value: 1 }], {
          verdict: 'retained:put_in',
          counted: true,
          page: null,
        }),
      ),
    ).toEqual({ failed: 0, retained: 1, 'retainedBy.put_in': 1 });
  });
});
