/**
 * **Machinery › Rollovers' reads and presses** (B01-8h-2, V1 (a)–V4 (a)): `seasons` over every shape
 * a season's record takes, newest first, with no person in the answer; `dormantPage` a page at a time;
 * *Dry run now* end to end (one run row, the press's; nothing written but its own record) and at each
 * refusal's edge; *Resume the pass* only for a stopped pass. Under the harness's limits.
 *
 * Timers are faked so nothing scheduled runs on its own: a press is a real trigger on a deployment,
 * and here it only ever reaches the test's scheduler.
 */

import {
  CHAIN_QUIET_MS,
  CRON_KILLED_AFTER_MS,
  DORMANT_PAGE_ENTRIES,
  DRY_RUN_COOLDOWN_MS,
  ROLLOVER_RECURRENCE_JOB,
  ROLLOVER_REFUSALS,
  ROLLOVER_STANDING_JOB,
  STANDING_STALE_MS,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { DRY_RUN_NOTE } from './importRuns';
import {
  dryRunStartArgs,
  ERROR_MAX,
  SEASONS_BACK,
  SEED_COUNTS_MAX,
  SEEDS_READ,
} from './machineryRollovers';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A December afternoon: outside both windows, season 2026, the next rollover into 2027. */
const NOW = Date.UTC(2026, 11, 3, 15, 0);
const SEASON = 2026;
const NEXT = 2027;

beforeEach(() => {
  vi.useFakeTimers();
  // Set apart from `useFakeTimers`: a clock a test moved would otherwise carry into the next.
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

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
};

async function seedPerson(t: T, subject: string, role: 'member' | 'moderator' | 'admin') {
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
      createdAt: NOW - 100 * DAY,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

type RunOver = Partial<Omit<Doc<'importRuns'>, '_id' | '_creationTime'>>;

/** A standing walk's row under its season's campaign id (the July pass, or a dry run). */
async function seedWalk(t: T, season: number, applied: boolean, over: RunOver = {}) {
  return await t.run((ctx) =>
    ctx.db.insert('importRuns', {
      kind: 'standing_rollover',
      label: `standing rollover into ${season}${applied ? '' : ' (dry)'}`,
      campaignId: `standing-rollover-${season}${applied ? '' : '-dry'}`,
      deployment: 'test',
      isProd: false,
      status: 'succeeded',
      startedAt: NOW - 10 * DAY,
      finishedAt: NOW - 10 * DAY + HOUR,
      progressAt: NOW - 10 * DAY + HOUR,
      counts: [],
      stages: [],
      failures: [],
      failuresTotal: 0,
      ...over,
    }),
  );
}

async function seedPage(
  t: T,
  runId: Id<'importRuns'>,
  page: number,
  order: 'areaDesc' | 'walk',
  bodyId: Id<'waterBodies'>,
  n = 1,
) {
  return await t.run((ctx) =>
    ctx.db.insert('rolloverDormantPages', {
      runId,
      season: NEXT,
      applied: order === 'walk',
      page,
      order,
      entries: Array.from({ length: n }, (_, i) => ({
        waterBodyId: bodyId,
        name: `Pond ${page}.${i}`,
        states: ['VT'],
        areaSqM: 1000 - i,
        completeHave: 3,
        completeOf: 10,
      })),
      writtenAt: NOW,
      keepUntil: NOW + 30 * DAY,
    }),
  );
}

type ChainOver = Partial<Doc<'cronRuns'>['chain'] & object>;

/** The recurrence pass's run: chained, its last step `quietMs` ago. */
async function seedPassRun(t: T, quietMs: number, chain: ChainOver = {}) {
  return await t.run((ctx) =>
    ctx.db.insert('cronRuns', {
      job: ROLLOVER_RECURRENCE_JOB,
      startedAt: NOW - DAY,
      finishedAt: NOW - DAY,
      outcome: 'ok',
      trigger: 'cron',
      chain: { open: 1, steps: 7, progressAt: NOW - quietMs, lines: 3, ...chain },
      keepUntil: NOW + 30 * DAY,
    }),
  );
}

type PassOver = Partial<Omit<Doc<'corpusPasses'>, '_id' | '_creationTime'>>;

async function seedPass(t: T, season: number, over: PassOver = {}) {
  return await t.run((ctx) =>
    ctx.db.insert('corpusPasses', {
      season,
      state: 'computing',
      startedAt: NOW - DAY,
      total: 0,
      decided: 0,
      oneWinter: 0,
      skippedBodies: 0,
      ...over,
    }),
  );
}

async function seedBodyRow(t: T, name = 'Pond') {
  return await t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond',
      source: 'osm',
      externalId: `way/${name}`,
      polygon: {
        type: 'Polygon',
        coordinates: [
          [
            [-72.01, 43.99],
            [-71.99, 43.99],
            [-71.99, 44.01],
            [-72.01, 43.99],
          ],
        ],
      },
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44, lng: -72 },
      dedupStatus: 'clean',
      createdAt: NOW,
    }),
  );
}

/** A canonical body through the import path, as the walk meets the corpus. */
async function importBody(t: T, externalId: string) {
  await t.mutation(internal.waterBodies.importCanonical, {
    bodies: [
      {
        source: 'osm' as const,
        externalId,
        osmId: externalId,
        name: `Lake ${externalId}`,
        type: 'lakePond' as const,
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
        surfaceAreaSqM: 1_000_000,
        states: ['VT'],
      },
    ],
  });
}

const scheduled = (t: T) => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());
const walks = (t: T) =>
  t.run(async (ctx) =>
    (await ctx.db.query('importRuns').collect()).filter((r) => r.kind === 'standing_rollover'),
  );
const audits = (t: T) => t.run((ctx) => ctx.db.query('moderationActions').collect());

// ── Gates ───────────────────────────────────────────────────────────────────────────────────────

describe('gates', () => {
  test('every read and press refuses a moderator and an anonymous caller', async () => {
    const t = harness();
    const mod = await seedPerson(t, 'mod', 'moderator');
    const runId = await seedWalk(t, NEXT, false);
    await seedPass(t, SEASON, { runId: await seedPassRun(t, 2 * HOUR) });
    for (const caller of [mod.as, t]) {
      await expect(
        caller.query(api.machineryRollovers.seasons, { season: SEASON }),
      ).rejects.toThrow();
      await expect(
        caller.query(api.machineryRollovers.dormantPage, { runId, page: 0 }),
      ).rejects.toThrow();
      await expect(caller.mutation(api.machineryRollovers.dryRunStanding, {})).rejects.toThrow();
      await expect(caller.mutation(api.machineryRollovers.resumePass, {})).rejects.toThrow();
    }
    expect(await walks(t)).toHaveLength(1);
    expect(await audits(t)).toHaveLength(0);
    expect(await scheduled(t)).toHaveLength(0);
  });
});

// ── seasons ─────────────────────────────────────────────────────────────────────────────────────

const RETAINED = [
  { name: 'retainedBy.activity', value: 40 },
  { name: 'retainedBy.curated', value: 3 },
  { name: 'retainedBy.favorited', value: 2 },
  { name: 'retainedBy.put_in', value: 5 },
];

describe('seasons', () => {
  test('every shape a season takes, newest first, exactly the view, and no person anywhere', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const body = await seedBodyRow(t);

    // 2027 (the coming July): no pass; a dry run going, mid-walk, its first page kept.
    const dry = await seedWalk(t, NEXT, false, {
      status: 'running',
      startedAt: NOW - 20 * MINUTE,
      finishedAt: undefined,
      progressAt: NOW - MINUTE,
      counts: [
        { name: 'pages', value: 30 },
        { name: 'scanned', value: 90 },
        { name: 'wouldDemote', value: 40 },
        { name: 'retained', value: 45 },
        { name: 'failed', value: 0 },
        { name: 'dormantPages', value: 1 },
      ],
    });
    await seedPage(t, dry, 0, 'areaDesc', body);
    // An older dry run into the same season: only the newest is read.
    await seedWalk(t, NEXT, false, { startedAt: NOW - 40 * DAY });

    // 2026: a pass computing with a live run; the July walk succeeded, `active` written, two pages.
    const liveRun = await seedPassRun(t, 2 * MINUTE);
    await seedPass(t, SEASON, { runId: liveRun, startedAt: NOW - 150 * DAY });
    const july = await seedWalk(t, SEASON, true, {
      startedAt: Date.UTC(2026, 6, 1, 3, 5),
      finishedAt: Date.UTC(2026, 6, 1, 4, 0),
      progressAt: Date.UTC(2026, 6, 1, 4, 0),
      counts: [
        { name: 'pages', value: 8300 },
        { name: 'scanned', value: 24900 },
        { name: 'active', value: 1500 },
        { name: 'demoted', value: 1440 },
        { name: 'retained', value: 50 },
        { name: 'failed', value: 1 },
        ...RETAINED,
        { name: 'dormantPages', value: 3 },
      ],
    });
    await seedPage(t, july, 0, 'walk', body);

    // 2025: the pass open, its run closed; a July walk from before B01-8h-2 — no `pages`, no
    // `failed`, no `active`: `null`s, never zeros.
    const closedRun = await seedPassRun(t, 100 * DAY, { open: 0 });
    await seedPass(t, 2025, {
      state: 'open',
      runId: closedRun,
      startedAt: Date.UTC(2025, 6, 1, 3),
      computedAt: Date.UTC(2025, 6, 1, 9),
      openedAt: Date.UTC(2025, 6, 1, 10),
      total: 12,
      decided: 4,
      oneWinter: 6,
    });
    await seedWalk(t, 2025, true, {
      startedAt: Date.UTC(2025, 6, 1, 3),
      finishedAt: Date.UTC(2025, 6, 1, 4),
      progressAt: undefined,
      counts: [
        { name: 'scanned', value: 20000 },
        { name: 'demoted', value: 900 },
        { name: 'retained', value: 80 },
      ],
    });

    // 2024: the pass done with no run on record; the July walk failed and marked failed by a
    // person (who, never read), held by a wait (who, never read), its error past the cut.
    await seedPass(t, 2024, {
      state: 'done',
      startedAt: Date.UTC(2024, 6, 1, 3),
      doneAt: Date.UTC(2024, 6, 2),
      doneByUserId: admin.id,
    });
    const actionId = await t.run((ctx) =>
      ctx.db.insert('moderationActions', {
        actorId: admin.id,
        action: 'mark_run_failed',
        targetType: 'importRun',
        targetId: 'x',
        reason: 'stuck',
        createdAt: NOW,
      } as Omit<Doc<'moderationActions'>, '_id' | '_creationTime'>),
    );
    await seedWalk(t, 2024, true, {
      status: 'failed',
      startedAt: Date.UTC(2024, 6, 14, 3),
      finishedAt: Date.UTC(2024, 6, 14, 5),
      error: 'x'.repeat(ERROR_MAX + 300),
      counts: [{ name: 'scanned', value: 12 }],
      markedFailed: { byUserId: admin.id, at: NOW, reason: 'stuck', actionId },
      stallWait: { until: NOW + HOUR, byUserId: admin.id, at: NOW, actionId },
    });

    // 2023: the pass ended, its run swept (the id names a row that's gone).
    const swept = await seedPassRun(t, 400 * DAY);
    await t.run((ctx) => ctx.db.delete(swept));
    await seedPass(t, 2023, {
      state: 'ended',
      runId: swept,
      startedAt: Date.UTC(2023, 6, 1),
      endedAt: Date.UTC(2024, 6, 1),
      endedOpen: 7,
      total: 9,
      decided: 2,
    });

    // Outside the window read: 2022's pass and 2028's dry run are never read.
    await seedPass(t, 2022, { state: 'done' });
    await seedWalk(t, 2028, false);

    const answer = await admin.as.query(api.machineryRollovers.seasons, { season: SEASON });
    expect(answer.seasons.map((s) => s.season)).toEqual([2027, 2026, 2025, 2024, 2023]);
    expect(answer.seasons).toHaveLength(SEASONS_BACK + 2);

    const [s27, s26, s25, s24, s23] = answer.seasons;
    expect(s27).toEqual({
      season: 2027,
      pass: null,
      standing: null,
      dryRun: {
        runId: dry,
        applied: false,
        status: 'running',
        startedAt: NOW - 20 * MINUTE,
        finishedAt: null,
        progressAt: NOW - MINUTE,
        markedFailed: false,
        stallWaitUntil: null,
        counts: { pages: 30, scanned: 90, active: 85, dormant: 40, retained: 45, failed: 0 },
        retainedBy: {},
        dormantPages: 1,
        dormantOrder: 'areaDesc',
        error: null,
      },
    });
    expect(s26).toEqual({
      season: 2026,
      pass: {
        state: 'computing',
        startedAt: NOW - 150 * DAY,
        computedAt: null,
        openedAt: null,
        doneAt: null,
        endedAt: null,
        endedOpen: null,
        total: 0,
        decided: 0,
        oneWinter: 0,
        skippedBodies: 0,
        run: {
          runId: liveRun,
          startedAt: NOW - DAY,
          finishedAt: NOW - DAY,
          outcome: 'ok',
          trigger: 'cron',
          chainOpen: 1,
          progressAt: NOW - 2 * MINUTE,
          steps: 7,
        },
      },
      standing: {
        runId: july,
        applied: true,
        status: 'succeeded',
        startedAt: Date.UTC(2026, 6, 1, 3, 5),
        finishedAt: Date.UTC(2026, 6, 1, 4, 0),
        progressAt: Date.UTC(2026, 6, 1, 4, 0),
        markedFailed: false,
        stallWaitUntil: null,
        // `active` as the row wrote it, not the sum.
        counts: {
          pages: 8300,
          scanned: 24900,
          active: 1500,
          dormant: 1440,
          retained: 50,
          failed: 1,
        },
        retainedBy: { activity: 40, curated: 3, favorited: 2, put_in: 5 },
        dormantPages: 3,
        dormantOrder: 'walk',
        error: null,
      },
      dryRun: null,
    });
    expect(s25?.pass).toMatchObject({
      state: 'open',
      computedAt: Date.UTC(2025, 6, 1, 9),
      openedAt: Date.UTC(2025, 6, 1, 10),
      total: 12,
      decided: 4,
      oneWinter: 6,
      run: { runId: closedRun, chainOpen: 0 },
    });
    expect(s25?.standing).toMatchObject({
      progressAt: null,
      counts: {
        pages: null,
        scanned: 20000,
        active: null,
        dormant: 900,
        retained: 80,
        failed: null,
      },
      retainedBy: {},
      dormantPages: 0,
      dormantOrder: null,
    });
    expect(s24?.pass).toMatchObject({ state: 'done', doneAt: Date.UTC(2024, 6, 2), run: null });
    expect(s24?.standing).toMatchObject({
      status: 'failed',
      markedFailed: true,
      stallWaitUntil: NOW + HOUR,
      counts: {
        pages: null,
        scanned: 12,
        active: null,
        dormant: null,
        retained: null,
        failed: null,
      },
    });
    expect(Array.from(s24?.standing?.error ?? '')).toHaveLength(ERROR_MAX);
    expect(s24?.standing?.error?.endsWith('…')).toBe(true);
    expect(s23?.pass).toMatchObject({ state: 'ended', endedOpen: 7, run: null });
    expect(answer.seeds).toEqual([]);

    // No person anywhere: not the marker's id, not the waiter's, not who closed the pass.
    const serialized = JSON.stringify(answer);
    expect(serialized).not.toContain(admin.id);
    expect(serialized).not.toContain('byUserId');
    expect(serialized).not.toContain('doneByUserId');
  });

  test('a pass computing over a stopped run reads its facts, never a verdict', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const stopped = await seedPassRun(t, CRON_KILLED_AFTER_MS + HOUR, { steps: 40 });
    await seedPass(t, SEASON, { runId: stopped, skippedBodies: 2 });
    // A failed dry run's short error is kept whole.
    await seedWalk(t, NEXT, false, { status: 'failed', error: 'Too many bytes read' });
    const { seasons } = await admin.as.query(api.machineryRollovers.seasons, { season: SEASON });
    expect(seasons[0]?.dryRun).toMatchObject({ status: 'failed', error: 'Too many bytes read' });
    expect(seasons[1]?.pass).toMatchObject({
      state: 'computing',
      skippedBodies: 2,
      run: { chainOpen: 1, steps: 40, progressAt: NOW - CRON_KILLED_AFTER_MS - HOUR },
    });
  });

  test('a season that isn’t a whole number is refused', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await expect(
      admin.as.query(api.machineryRollovers.seasons, { season: 2026.5 }),
    ).rejects.toThrow(/whole season/);
  });

  test('a run row with no chain record reads `null`s for its chain', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const runId = await t.run((ctx) =>
      ctx.db.insert('cronRuns', {
        job: ROLLOVER_RECURRENCE_JOB,
        startedAt: NOW - DAY,
        finishedAt: NOW - DAY,
        outcome: 'failed',
        trigger: 'manual',
        keepUntil: NOW + DAY,
      }),
    );
    await seedPass(t, SEASON, { runId });
    const { seasons } = await admin.as.query(api.machineryRollovers.seasons, { season: SEASON });
    expect(seasons[1]?.pass?.run).toEqual({
      runId,
      startedAt: NOW - DAY,
      finishedAt: NOW - DAY,
      outcome: 'failed',
      trigger: 'manual',
      chainOpen: null,
      progressAt: null,
      steps: null,
    });
  });

  test('the newest standing seeds, at most five, their tallies cut, applied from their notes', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const seed = (i: number, over: RunOver) =>
      t.run((ctx) =>
        ctx.db.insert('importRuns', {
          kind: 'standing_seed',
          label: `standing seed ${i}`,
          deployment: 'test',
          isProd: false,
          status: 'succeeded',
          startedAt: NOW - (10 - i) * DAY,
          finishedAt: NOW - (10 - i) * DAY + MINUTE,
          counts: [{ name: 'demoted', value: i }],
          stages: [],
          failures: [],
          failuresTotal: 0,
          ...over,
        }),
      );
    await seed(0, {});
    await seed(1, { campaignId: 'seed-1' });
    await seed(2, { notes: [DRY_RUN_NOTE] });
    await seed(3, {
      counts: Array.from({ length: 20 }, (_, k) => ({ name: `c${k}`, value: k })),
    });
    await seed(4, { status: 'failed', error: 'boom' });
    await seed(5, { status: 'running', finishedAt: undefined });
    // Not a seed: never listed.
    await seedWalk(t, NEXT, false);

    const { seeds } = await admin.as.query(api.machineryRollovers.seasons, { season: SEASON });
    expect(seeds).toHaveLength(SEEDS_READ);
    expect(seeds.map((s) => s.label)).toEqual([
      'standing seed 5',
      'standing seed 4',
      'standing seed 3',
      'standing seed 2',
      'standing seed 1',
    ]);
    expect(seeds.map((s) => s.applied)).toEqual([null, true, true, false, true]);
    expect(seeds[0]).toMatchObject({ status: 'running', finishedAt: null, campaignId: null });
    expect(seeds[2]?.counts).toHaveLength(SEED_COUNTS_MAX);
    expect(seeds[4]).toMatchObject({
      campaignId: 'seed-1',
      counts: [{ name: 'demoted', value: 1 }],
    });
  });
});

// ── dormantPage ─────────────────────────────────────────────────────────────────────────────────

describe('dormantPage', () => {
  test('one page, `null` past the last or for a run that is gone; refused off the whole numbers', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const body = await seedBodyRow(t);
    const runId = await seedWalk(t, NEXT, false, {
      counts: [{ name: 'dormantPages', value: 2 }],
    });
    await seedPage(t, runId, 0, 'areaDesc', body, DORMANT_PAGE_ENTRIES);
    await seedPage(t, runId, 1, 'areaDesc', body, 3);

    const first = await admin.as.query(api.machineryRollovers.dormantPage, { runId, page: 0 });
    expect(first).toMatchObject({
      runId,
      season: NEXT,
      applied: false,
      page: 0,
      pages: 2,
      order: 'areaDesc',
    });
    expect(first?.entries).toHaveLength(DORMANT_PAGE_ENTRIES);
    const second = await admin.as.query(api.machineryRollovers.dormantPage, { runId, page: 1 });
    expect(second?.entries.map((e) => e.name)).toEqual(['Pond 1.0', 'Pond 1.1', 'Pond 1.2']);
    expect(second?.entries[0]).toEqual({
      waterBodyId: body,
      name: 'Pond 1.0',
      states: ['VT'],
      areaSqM: 1000,
      completeHave: 3,
      completeOf: 10,
    });
    expect(await admin.as.query(api.machineryRollovers.dormantPage, { runId, page: 2 })).toBeNull();

    for (const page of [-1, 1.5, Number.NaN]) {
      await expect(
        admin.as.query(api.machineryRollovers.dormantPage, { runId, page }),
      ).rejects.toThrow(/whole number/);
    }

    await t.run((ctx) => ctx.db.delete(runId));
    expect(await admin.as.query(api.machineryRollovers.dormantPage, { runId, page: 0 })).toBeNull();
  });

  test('a walk between its page and its next beat counts the page it has', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    const body = await seedBodyRow(t);
    const runId = await seedWalk(t, NEXT, false, { status: 'running' });
    await seedPage(t, runId, 0, 'areaDesc', body);
    const page = await admin.as.query(api.machineryRollovers.dormantPage, { runId, page: 0 });
    expect(page?.pages).toBe(1);
  });
});

/**
 * A press at exactly {@link PRESS}. The harness's commit clock runs ahead of a frozen fake clock (a
 * transaction's time is never before the last commit's), so a press right after its seeds would read
 * `NOW + 1 ms`: an edge test seeds at `NOW`, then moves the clock clear of its commits.
 */
const PRESS = NOW + HOUR;
async function expectPress(as: { mutation: T['mutation'] }, refusal: string | null) {
  vi.setSystemTime(PRESS);
  const press = as.mutation(api.machineryRollovers.dryRunStanding, {});
  if (refusal === null) await expect(press).resolves.toMatchObject({ season: NEXT });
  else await expect(press).rejects.toThrow(refusal);
  vi.setSystemTime(NOW);
}

// ── Dry run now ─────────────────────────────────────────────────────────────────────────────────

describe('dryRunStanding', () => {
  test('end to end: one run row (the press’s), one audit row, the walk on that row — and nothing else written', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedPerson(t, 'mod', 'moderator');
    for (let i = 0; i < 4; i++) await importBody(t, `osm/${i}`);
    // The import's own follow-ups run first, so the snapshot holds still for the press alone.
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.setSystemTime(NOW);
    const tables = Object.keys(schema.tables) as (keyof typeof schema.tables)[];
    const snapshot = () =>
      t.run(async (ctx) => {
        const out: Record<string, unknown[]> = {};
        for (const table of tables) out[table] = await ctx.db.query(table).collect();
        return out;
      });
    const before = await snapshot();
    const queued = new Set((await scheduled(t)).map((f) => f._id));

    const receipt = await admin.as.mutation(api.machineryRollovers.dryRunStanding, {});
    expect(receipt.season).toBe(NEXT);
    const opened = await walks(t);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({
      _id: receipt.runId,
      status: 'running',
      campaignId: `standing-rollover-${NEXT}-dry`,
    });
    const [audit, ...more] = await audits(t);
    expect(more).toHaveLength(0);
    expect(audit).toMatchObject({
      actorId: admin.id,
      action: 'dry_run_rollover',
      targetType: 'cronJob',
      targetId: ROLLOVER_STANDING_JOB,
      metadata: { season: NEXT },
    });
    const jobs = (await scheduled(t)).filter((f) => !queued.has(f._id));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.name).toBe('standing:runStandingRollover');
    expect(jobs[0]?.args[0]).toEqual({ season: NEXT, apply: false, runId: receipt.runId });

    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const after = await snapshot();
    const finished = await walks(t);
    expect(finished).toHaveLength(1);
    expect(finished[0]).toMatchObject({ _id: receipt.runId, status: 'succeeded' });
    expect(finished[0]?.counts).toEqual(
      expect.arrayContaining([
        { name: 'scanned', value: 4 },
        { name: 'wouldDemote', value: 4 },
      ]),
    );
    // Only its own record moved: the run, its going-dormant pages, the one audit row.
    const changed = tables.filter(
      (table) => JSON.stringify(before[table]) !== JSON.stringify(after[table]),
    );
    expect(
      changed.filter(
        (x) => !['importRuns', 'rolloverDormantPages', 'moderationActions'].includes(x),
      ),
    ).toEqual([]);
    expect(after.moderationActions).toHaveLength(1);
    expect(after.waterBodies).toEqual(before.waterBodies);
  });

  test('the run the press opens reads exactly as the one the walk opens itself', async () => {
    const t = harness();
    await t.action(internal.standing.runStandingRollover, { season: NEXT, apply: false });
    const [own] = await walks(t);
    const args = dryRunStartArgs(NEXT);
    expect(own).toMatchObject({
      kind: args.kind,
      label: args.label,
      campaignId: args.campaignId,
      deployment: args.deployment,
      isProd: args.isProd,
      scope: args.scope,
      stages: args.stages,
    });
  });

  test('two presses in one instant: one run, the second refused', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await admin.as.mutation(api.machineryRollovers.dryRunStanding, {});
    await expect(admin.as.mutation(api.machineryRollovers.dryRunStanding, {})).rejects.toThrow(
      ROLLOVER_REFUSALS.dryRunRunning,
    );
    expect(await walks(t)).toHaveLength(1);
    expect(await audits(t)).toHaveLength(1);
    expect(await scheduled(t)).toHaveLength(1);
  });

  describe('the window’s edges (UTC)', () => {
    const cases: [string, number, string | null][] = [
      ['30 June 23:59:59.999: allowed', Date.UTC(2027, 5, 30, 23, 59, 59, 999), null],
      ['1 July 00:00: refused', Date.UTC(2027, 6, 1), ROLLOVER_REFUSALS.dryRunInWindow],
      [
        '14 July 23:59:59.999: refused',
        Date.UTC(2027, 6, 14, 23, 59, 59, 999),
        ROLLOVER_REFUSALS.dryRunInWindow,
      ],
      ['15 July 00:00: allowed', Date.UTC(2027, 6, 15), null],
    ];
    for (const [name, at, refusal] of cases) {
      test(name, async () => {
        vi.setSystemTime(at);
        const t = harness();
        const admin = await seedPerson(t, 'admin', 'admin');
        const press = admin.as.mutation(api.machineryRollovers.dryRunStanding, {});
        if (refusal === null)
          await expect(press).resolves.toMatchObject({ runId: expect.any(String) });
        else await expect(press).rejects.toThrow(refusal);
      });
    }

    test('15 July previews the next year’s July', async () => {
      vi.setSystemTime(Date.UTC(2027, 6, 15));
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      expect(await admin.as.mutation(api.machineryRollovers.dryRunStanding, {})).toMatchObject({
        season: 2028,
      });
    });
  });

  describe('a walk going', () => {
    test('a dry run going is refused; the same run silent past the stale bound is not', async () => {
      for (const [quietMs, refusal] of [
        [STANDING_STALE_MS - 1, ROLLOVER_REFUSALS.dryRunRunning],
        [STANDING_STALE_MS, null],
      ] as const) {
        const t = harness();
        const admin = await seedPerson(t, 'admin', 'admin');
        await seedWalk(t, NEXT, false, {
          status: 'running',
          startedAt: NOW - 7 * HOUR,
          finishedAt: undefined,
          progressAt: PRESS - quietMs,
        });
        await expectPress(admin.as, refusal);
      }
    });

    test('a running row with no beat is judged from its start', async () => {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      const going = await seedWalk(t, NEXT, false, {
        status: 'running',
        startedAt: NOW - HOUR,
        finishedAt: undefined,
        progressAt: undefined,
      });
      await expect(admin.as.mutation(api.machineryRollovers.dryRunStanding, {})).rejects.toThrow(
        ROLLOVER_REFUSALS.dryRunRunning,
      );
      await t.run((ctx) => ctx.db.patch(going, { startedAt: NOW - STANDING_STALE_MS }));
      await expect(
        admin.as.mutation(api.machineryRollovers.dryRunStanding, {}),
      ).resolves.toMatchObject({ season: NEXT });
    });

    test('this season’s July pass still going is refused', async () => {
      vi.setSystemTime(Date.UTC(2026, 6, 15, 1));
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedWalk(t, SEASON, true, {
        status: 'running',
        startedAt: Date.UTC(2026, 6, 14, 23),
        finishedAt: undefined,
        progressAt: Date.UTC(2026, 6, 15, 0, 59),
      });
      await expect(admin.as.mutation(api.machineryRollovers.dryRunStanding, {})).rejects.toThrow(
        ROLLOVER_REFUSALS.dryRunRunning,
      );
    });

    test('an older July pass running or last July’s finished never refuses', async () => {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedWalk(t, SEASON - 1, true, {
        status: 'running',
        finishedAt: undefined,
        progressAt: NOW,
      });
      await seedWalk(t, SEASON, true);
      await expect(
        admin.as.mutation(api.machineryRollovers.dryRunStanding, {}),
      ).resolves.toMatchObject({ season: NEXT });
    });
  });

  describe('the cooldown’s edge', () => {
    test('a dry run finished a millisecond inside the week is refused; at the week, allowed', async () => {
      for (const [agoMs, refusal] of [
        [DRY_RUN_COOLDOWN_MS - 1, ROLLOVER_REFUSALS.dryRunRecent],
        [DRY_RUN_COOLDOWN_MS, null],
      ] as const) {
        const t = harness();
        const admin = await seedPerson(t, 'admin', 'admin');
        await seedWalk(t, NEXT, false, {
          startedAt: PRESS - DRY_RUN_COOLDOWN_MS - HOUR,
          finishedAt: PRESS - agoMs,
        });
        await expectPress(admin.as, refusal);
      }
    });

    test('a failed dry run doesn’t start the cooldown (it has no numbers to wait on)', async () => {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedWalk(t, NEXT, false, { status: 'failed', finishedAt: NOW - HOUR });
      await expect(
        admin.as.mutation(api.machineryRollovers.dryRunStanding, {}),
      ).resolves.toMatchObject({ season: NEXT });
    });

    test('a dry run into another season never starts it', async () => {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedWalk(t, SEASON, false, { finishedAt: NOW - HOUR });
      await expect(
        admin.as.mutation(api.machineryRollovers.dryRunStanding, {}),
      ).resolves.toMatchObject({ season: NEXT });
    });
  });
});

// ── Resume the pass ─────────────────────────────────────────────────────────────────────────────

describe('resumePass', () => {
  const passes = (t: T) => t.run((ctx) => ctx.db.query('corpusPasses').collect());

  test('refused with no pass, and it never starts one', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await expect(admin.as.mutation(api.machineryRollovers.resumePass, {})).rejects.toThrow(
      ROLLOVER_REFUSALS.passNotStopped,
    );
    expect(await passes(t)).toHaveLength(0);
    expect(await scheduled(t)).toHaveLength(0);
    expect(await audits(t)).toHaveLength(0);
  });

  test('refused while the run is live (running, quiet)', async () => {
    for (const quietMs of [MINUTE, CHAIN_QUIET_MS + MINUTE]) {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedPass(t, SEASON, { runId: await seedPassRun(t, quietMs) });
      await expect(admin.as.mutation(api.machineryRollovers.resumePass, {})).rejects.toThrow(
        ROLLOVER_REFUSALS.passNotStopped,
      );
      expect(await scheduled(t)).toHaveLength(0);
    }
  });

  test('refused for an open, done or ended pass, whatever its run', async () => {
    for (const state of ['open', 'done', 'ended'] as const) {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedPass(t, SEASON, { state, runId: await seedPassRun(t, 2 * DAY) });
      await expect(admin.as.mutation(api.machineryRollovers.resumePass, {})).rejects.toThrow(
        ROLLOVER_REFUSALS.passNotStopped,
      );
      expect(await scheduled(t)).toHaveLength(0);
    }
  });

  test('only this season’s pass: a stopped pass from last season is not resumed', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedPass(t, SEASON - 1, { runId: await seedPassRun(t, 2 * DAY) });
    await expect(admin.as.mutation(api.machineryRollovers.resumePass, {})).rejects.toThrow(
      ROLLOVER_REFUSALS.passNotStopped,
    );
  });

  const resumable: [string, PassOver, 'restart' | 'beginOpening' | 'resumeOpening', string][] = [
    ['discovery unfinished: restart', {}, 'restart', 'recurrence:startRecurrenceRun'],
    [
      'every body computed, the opening never begun: beginOpening',
      { discoveredAt: NOW - DAY },
      'beginOpening',
      'corpusPasses:openPass',
    ],
    [
      'stopped mid-opening: resumeOpening',
      { discoveredAt: NOW - DAY, opening: { phase: 'patterns', cursor: null } },
      'resumeOpening',
      'corpusPasses:openPass',
    ],
  ];
  for (const [name, over, action, fn] of resumable) {
    test(`a stopped run, ${name}`, async () => {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      const stopped = await seedPassRun(t, CRON_KILLED_AFTER_MS + MINUTE);
      await seedPass(t, SEASON, { runId: stopped, ...over });
      expect(await admin.as.mutation(api.machineryRollovers.resumePass, {})).toEqual({
        action,
        season: SEASON,
      });
      const names = (await scheduled(t)).map((f) => f.name);
      expect(names).toContain(fn);
      const [pass, ...others] = await passes(t);
      expect(others).toHaveLength(0);
      expect(pass?.runId).not.toBe(stopped);
      const [audit, ...more] = await audits(t);
      expect(more).toHaveLength(0);
      expect(audit).toMatchObject({
        actorId: admin.id,
        action: 'resume_rollover_pass',
        targetType: 'cronJob',
        targetId: ROLLOVER_RECURRENCE_JOB,
        metadata: { season: SEASON, action },
      });
    });
  }

  test('a closed run, and a pass with no run on record, resume too', async () => {
    for (const runId of ['closed', 'none'] as const) {
      const t = harness();
      const admin = await seedPerson(t, 'admin', 'admin');
      await seedPass(t, SEASON, {
        ...(runId === 'closed' ? { runId: await seedPassRun(t, HOUR, { open: 0 }) } : {}),
      });
      expect(await admin.as.mutation(api.machineryRollovers.resumePass, {})).toEqual({
        action: 'restart',
        season: SEASON,
      });
      expect(await passes(t)).toHaveLength(1);
    }
  });

  test('a second press, the run now live, is refused', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedPass(t, SEASON, { runId: await seedPassRun(t, CRON_KILLED_AFTER_MS + MINUTE) });
    await admin.as.mutation(api.machineryRollovers.resumePass, {});
    await expect(admin.as.mutation(api.machineryRollovers.resumePass, {})).rejects.toThrow(
      ROLLOVER_REFUSALS.passNotStopped,
    );
    expect(await audits(t)).toHaveLength(1);
  });

  test('Co33 end to end: a stopped pass with nothing to recompute resumes to done', async () => {
    const t = harness();
    const admin = await seedPerson(t, 'admin', 'admin');
    await seedPass(t, SEASON, {
      runId: await seedPassRun(t, CRON_KILLED_AFTER_MS + MINUTE),
      discoveredAt: NOW - DAY,
    });
    expect(await admin.as.mutation(api.machineryRollovers.resumePass, {})).toMatchObject({
      action: 'beginOpening',
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [pass] = await passes(t);
    expect(pass).toMatchObject({ state: 'done', total: 0 });
  });
});
