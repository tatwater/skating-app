/**
 * **The pass's reads** (B01-7d, GR38, GR40–GR42): the season's pass on `lanes`, Recurrence's and
 * Promotion candidates' rows and items through `corpusTasks.listPage` and `item` (by task, by
 * `pattern:` and `hazard:` refs), Recurrence's read-only tabs, Promotion's decided tabs, and the tab
 * counts. The world is `corpusPassTasks.test.ts`': *Ridge Lake*'s pattern (three winters) holding its
 * 2029 pin, *Gas Pond*'s 2029 pin alone (its one-winter pattern on the *1 winter* tab); season 2030.
 *
 * Mutation-checked (each run, seen to fail the tests named, then restored):
 *  - **R1** the read-only tabs' range without its lower bound (`by_suppressed` read bare): *the
 *    read-only tabs…* (every pattern listed as suppressed);
 *  - **R2** `wintersOf` reading the window from the newest winter forward: *a row draws…*.
 */

import {
  CORPUS_LANE_MAX_PAGE,
  hazardRef,
  PASS_NO_SUCH_TAB,
  patternRef,
  seasonOf,
  seasonStartMs,
} from '@skating/core';
import { convexTest } from 'convex-test';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { passTaskDrifts } from './lib/corpusPass';
import { countKeysOf } from './lib/corpusTasks';
import { promotionTabTasks } from './lib/corpusViews/promotion';
import { wintersOf } from './lib/corpusViews/recurrence';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const DAY = 86_400_000;
const SEASON = 2030;
const JULY_2 = Date.UTC(SEASON, 6, 2, 14);

const backend = () => convexTest(schema, modules);
type T = ReturnType<typeof backend>;

afterEach(() => {
  vi.useRealTimers();
});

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

async function seedUser(t: T, subject: string, role: 'member' | 'moderator' | 'admin' = 'member') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: subject,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

async function seedBody(t: T, name: string, at = 0) {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [at, 0],
            [at, 1],
            [at + 1, 1],
            [at + 1, 0],
            [at, 0],
          ],
        ],
      },
      bbox: { minLat: 0, minLng: at, maxLat: 1, maxLng: at + 1 },
      centroid: { lat: 0.5, lng: at + 0.5 },
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  );
}

async function seedHazard(
  t: T,
  waterBodyId: Id<'waterBodies'>,
  authorId: Id<'profiles'>,
  season: number,
  at = 0,
) {
  const reported = seasonStartMs(season) + 190 * DAY;
  return t.run((ctx) =>
    ctx.db.insert('hazards', {
      waterBodyId,
      type: 'pressure_ridge',
      geometryKind: 'point_radius' as const,
      geometry: { type: 'Point' as const, coordinates: [at + 0.5, 0.5] },
      radiusMeters: 30,
      bbox: { minLat: 0.4995, minLng: at + 0.4995, maxLat: 0.5005, maxLng: at + 0.5005 },
      createdByUserId: authorId,
      photoIds: [],
      status: 'active' as const,
      moderationStatus: 'visible' as const,
      firstReportedAt: reported,
      lastConfirmedAt: reported,
      confirmCount: 0,
      goneCount: 0,
      createdAt: reported,
    }),
  );
}

const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);
const tasks = (t: T) => t.run((ctx) => ctx.db.query('corpusTasks').collect());
const passRow = (t: T, season = SEASON) =>
  t.run((ctx) =>
    ctx.db
      .query('corpusPasses')
      .withIndex('by_season', (q) => q.eq('season', season))
      .first(),
  );
const taskOf = async (t: T, subjectId: string) =>
  (await tasks(t)).find((x) => x.subjectId === subjectId) as Doc<'corpusTasks'>;

/** The world above, its pass opened by a window tick. */
async function world() {
  vi.useFakeTimers();
  vi.setSystemTime(JULY_2);
  const t = backend();
  const author = await seedUser(t, 'author');
  const mod = await seedUser(t, 'mod', 'moderator');
  const ridge = await seedBody(t, 'Ridge Lake');
  for (const season of [2027, 2028]) await seedHazard(t, ridge, author.id, season);
  const ridgePin = await seedHazard(t, ridge, author.id, 2029);
  const gas = await seedBody(t, 'Gas Pond', 5);
  const gasPin = await seedHazard(t, gas, author.id, 2029, 5);
  await t.mutation(internal.recurrence.maybeRunRollover, {});
  await drain(t);
  const pattern = (await t.run((ctx) =>
    ctx.db
      .query('hazardRecurrence')
      .withIndex('by_water_body', (q) => q.eq('waterBodyId', ridge))
      .first(),
  )) as Doc<'hazardRecurrence'>;
  return { t, author, mod, ridge, gas, ridgePin, gasPin, pattern };
}

/** Every count row equals a recount of the open tasks, and the pass row a recount of its tasks. */
async function expectTallies(t: T, season = SEASON) {
  const all = await tasks(t);
  const want = new Map<string, number>();
  for (const task of all) {
    for (const key of countKeysOf(task)) want.set(key, (want.get(key) ?? 0) + 1);
  }
  const rows = await t.run((ctx) => ctx.db.query('corpusTaskCounts').collect());
  for (const row of rows) expect(row.count, row.key).toBe(want.get(row.key) ?? 0);
  for (const [key, count] of want) expect(rows.find((r) => r.key === key)?.count, key).toBe(count);
  const pass = await passRow(t, season);
  const mine = all.filter((x) => x.season === season);
  expect(pass?.total).toBe(mine.filter((x) => x.status !== 'left').length);
  expect(pass?.decided).toBe(mine.filter((x) => x.status === 'decided').length);
}

/** A landmark beside a lake's ridge. */
async function seedLandmark(t: T, waterBodyId: Id<'waterBodies'>, name: string, lng = 0.5) {
  await t.run((ctx) =>
    ctx.db.insert('bodyLandmarks', {
      waterBodyId,
      name,
      kind: 'point',
      point: { lat: 0.5005, lng },
      source: 'osm',
      externalIds: [],
      aliases: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
}

describe('the season’s pass on lanes (GR38)', () => {
  test('open with its counts; done on the last decision; the pass lanes counted', async () => {
    const { t, mod, pattern, gasPin } = await world();
    const read = await mod.as.query(api.corpusTasks.lanes, { now: Date.now() });
    expect(read.pass).toMatchObject({
      show: 'dressed',
      state: 'open',
      total: 3,
      decided: 0,
      alarm: false,
      season: SEASON,
      skippedBodies: 0,
    });
    expect(read.pass?.computedAt).toBeGreaterThan(0);
    expect(read.lanes.recurrence).toEqual({ open: 1, facets: { twoOrMore: 1 } });
    expect(read.lanes.promotion).toEqual({ open: 2, facets: {} });
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'promote',
      reason: 'every winter',
    });
    // The pin it holds is decided with its backlink, by the members' job (B01-7d).
    await drain(t);
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, gasPin))._id,
      verb: 'leaveHidden',
    });
    const done = await mod.as.query(api.corpusTasks.lanes, { now: Date.now() });
    expect(done.pass).toMatchObject({ show: 'collapsed', state: 'done', open: 0 });
    await expectTallies(t);
  });

  test('in the window with no row: starts this week; a pass that opened empty: nothing to decide', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(JULY_2);
    const t = backend();
    const mod = await seedUser(t, 'mod', 'moderator');
    expect((await mod.as.query(api.corpusTasks.lanes, { now: JULY_2 })).pass).toMatchObject({
      show: 'dressed',
      state: 'startsThisWeek',
      alarm: false,
    });
    await t.mutation(internal.recurrence.maybeRunRollover, {});
    await drain(t);
    expect((await mod.as.query(api.corpusTasks.lanes, { now: Date.now() })).pass).toMatchObject({
      show: 'collapsed',
      state: 'nothingToDecide',
    });
  });
});

describe('Recurrence’s rows and items (board 4.8)', () => {
  test('a row draws the pattern as stored: its winters, pins, people, window and its candidate', async () => {
    const { mod, ridge, pattern } = await world();
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence' });
    expect(page.rows).toHaveLength(1);
    const row = page.rows[0] as Extract<(typeof page.rows)[number], { lane: 'recurrence' }>;
    expect(row).toMatchObject({
      lane: 'recurrence',
      pattern: pattern._id,
      lake: 'Ridge Lake',
      place: null,
      family: pattern.family,
      type: 'pressure_ridge',
      pins: 3,
      people: 1,
      seen: 3,
      window: pattern.windowSeasons,
      alsoCandidate: true,
      tab: 'twoOrMore',
    });
    expect('taskId' in row && row.body.id).toBe(ridge);
    // Oldest winter first, each pin's day of the season where the pattern stores its dates (GR41).
    expect(row.winters.map((w) => w.season)).toEqual([2027, 2028, 2029, 2030]);
    expect(row.winters.map((w) => w.seen)).toEqual([true, true, true, false]);
    expect(row.winters[0]?.days).toEqual([190]);
    expect(row.winters[3]?.days).toEqual([]);
    expect('can' in row && row.can).toEqual({
      promotePattern: null,
      suppressPattern: null,
      recompute: null,
    });
  });

  test('a pattern computed before its members’ dates draws its winters, not recorded', async () => {
    const { t, mod, pattern } = await world();
    await t.run((ctx) => ctx.db.patch(pattern._id, { memberReportedAt: undefined }));
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence' });
    const row = page.rows[0] as Extract<(typeof page.rows)[number], { lane: 'recurrence' }>;
    expect(row.winters.every((w) => w.days === null)).toBe(true);
  });

  test('the item by its pattern’s ref: members newest first, the shape it keeps, the landmark near it', async () => {
    const { t, mod, ridge, pattern } = await world();
    await seedLandmark(t, ridge, 'Black Point');
    await seedLandmark(t, ridge, 'Far Cove', 0.6);
    const read = await mod.as.query(api.corpusTasks.item, { ref: patternRef(pattern._id) });
    const item = read.item as Extract<NonNullable<typeof read.item>, { lane: 'recurrence' }>;
    expect(item).toMatchObject({
      lane: 'recurrence',
      membersCapped: false,
      nearLandmark: 'Black Point',
      suggestedType: pattern.suggestedFeatureType ?? null,
      computedAt: pattern.computedAt,
    });
    expect('taskId' in item).toBe(true);
    expect(item.members.map((m) => m.season)).toEqual([2029, 2028, 2027]);
    expect(item.members.filter((m) => m.representative)).toHaveLength(1);
    expect(item.members[0]?.by?.displayName).toBe('author');
    expect(item.representative?.radiusMeters).toBe(30);
    expect(item.representative?.rings[0]?.length).toBeGreaterThan(3);
  });

  test('a pattern in no pass is its own item, on the tab it reads as (GR40)', async () => {
    const { t, mod, gas } = await world();
    const oneWinter = (await t.run((ctx) =>
      ctx.db
        .query('hazardRecurrence')
        .withIndex('by_water_body', (q) => q.eq('waterBodyId', gas))
        .first(),
    )) as Doc<'hazardRecurrence'>;
    const read = await mod.as.query(api.corpusTasks.item, { ref: patternRef(oneWinter._id) });
    expect(read.item).toMatchObject({
      lane: 'recurrence',
      tab: 'oneWinter',
      decided: null,
      can: {},
    });
    expect(read.item !== null && 'taskId' in read.item).toBe(false);
  });

  test('a search by the lake’s id finds its patterns (the Hazards tab’s link, GR49)', async () => {
    const { mod, ridge, pattern } = await world();
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence', q: ridge });
    expect(page.rows.map((r) => ('pattern' in r ? r.pattern : null))).toEqual([pattern._id]);
  });
});

describe('Recurrence’s read-only tabs (GR40)', () => {
  test('1 winter, Suppressed, Promoted, Stale: each its own rows, the Suppressed row unsuppresses', async () => {
    const { t, mod, gas, pattern } = await world();
    const tab = async (name: 'oneWinter' | 'suppressed' | 'promoted' | 'stale') =>
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence', tab: name })).rows;
    const one = await tab('oneWinter');
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({
      lane: 'recurrence',
      lake: 'Gas Pond',
      tab: 'oneWinter',
      decided: null,
    });
    expect(one[0] && 'ref' in one[0] && one[0].ref).toMatch(/^pattern:/);
    for (const name of ['suppressed', 'promoted', 'stale'] as const)
      expect(await tab(name)).toEqual([]);
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'suppress',
      reason: 'a shadow',
    });
    const suppressed = await tab('suppressed');
    expect(suppressed).toHaveLength(1);
    expect(suppressed[0]).toMatchObject({ pattern: pattern._id, can: { unsuppressPattern: null } });
    await mod.as.mutation(api.recurrence.unsuppress, { recurrenceId: pattern._id, reason: 'real' });
    expect(await tab('suppressed')).toEqual([]);
    expect((await taskOf(t, pattern._id)).status).toBe('open');
    void gas;
  });

  test('a search by a lake’s id finds its patterns on each read-only tab (the Hazards tab’s link)', async () => {
    const { t, mod, gas, ridge, pattern } = await world();
    const search = async (tab: 'oneWinter' | 'suppressed' | 'promoted' | 'stale', q: string) =>
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence', tab, q })).rows.map(
        (r) => ('pattern' in r ? r.pattern : null),
      );
    const oneWinter = (await t.run((ctx) =>
      ctx.db
        .query('hazardRecurrence')
        .withIndex('by_water_body', (q) => q.eq('waterBodyId', gas))
        .first(),
    )) as Doc<'hazardRecurrence'>;
    expect(await search('oneWinter', gas)).toEqual([oneWinter._id]);
    expect(await search('oneWinter', ridge)).toEqual([]);
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'suppress',
      reason: 'a shadow',
    });
    expect(await search('suppressed', ridge)).toEqual([pattern._id]);
    expect(await search('suppressed', gas)).toEqual([]);
    expect(await search('stale', ridge)).toEqual([]);
  });

  test('a read-only tab’s search that fills its page says more may match, by name or by id', async () => {
    const { t, mod, ridge, pattern } = await world();
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'suppress',
      reason: 'a shadow',
    });
    // A second suppressed pattern on the same lake: two matches for a page of one.
    await t.run(async (ctx) => {
      const row = (await ctx.db.get(pattern._id)) as Doc<'hazardRecurrence'>;
      const { _id, _creationTime, ...rest } = row;
      await ctx.db.insert('hazardRecurrence', { ...rest, priority: row.priority - 1 });
    });
    for (const q of ['Ridge', ridge as string]) {
      const page = await mod.as.query(api.corpusTasks.listPage, {
        lane: 'recurrence',
        tab: 'suppressed',
        q,
        pageSize: 1,
      });
      expect(page.rows, q).toHaveLength(1);
      expect(page.scanBudgetSpent, q).toBe(true);
      const all = await mod.as.query(api.corpusTasks.listPage, {
        lane: 'recurrence',
        tab: 'suppressed',
        q,
      });
      expect(all.rows, q).toHaveLength(2);
      expect(all.scanBudgetSpent, q).toBe(false);
    }
  });

  test('a pattern the pass suppressed opens from its Suppressed row as the pattern, offering Unsuppress', async () => {
    const { t, mod, pattern } = await world();
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'suppress',
      reason: 'a shadow',
    });
    const [row] = (
      await mod.as.query(api.corpusTasks.listPage, { lane: 'recurrence', tab: 'suppressed' })
    ).rows;
    const ref = row && 'ref' in row ? (row.ref as string) : '';
    const read = await mod.as.query(api.corpusTasks.item, { ref, lane: 'recurrence' });
    // Not the decided task (whose view draws no Unsuppress): the pattern, as its row is.
    expect(read.item !== null && 'taskId' in read.item).toBe(false);
    expect(read.item).toMatchObject({ tab: 'suppressed', can: { unsuppressPattern: null } });
    // While its task is open, the same ref is the task (the Hazards tab's link, GR49).
    await mod.as.mutation(api.recurrence.unsuppress, { recurrenceId: pattern._id, reason: 'real' });
    const open = await mod.as.query(api.corpusTasks.item, { ref, lane: 'recurrence' });
    expect(open.item !== null && 'taskId' in open.item).toBe(true);
  });

  test('a kept pattern whose representative pin was erased is left out, never failing its tab', async () => {
    const { t, mod, pattern } = await world();
    await mod.as.mutation(api.corpusPass.decidePattern, {
      taskId: (await taskOf(t, pattern._id))._id,
      verb: 'suppress',
      reason: 'a shadow',
    });
    // A withdrawn pin is erased 30 days on (`erasure.ts`); a pattern a person kept outlives it.
    await t.run((ctx) => ctx.db.delete(pattern.representativeHazardId));
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'recurrence',
      tab: 'suppressed',
    });
    expect(page.rows).toEqual([]);
    const found = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'recurrence',
      tab: 'suppressed',
      q: 'Ridge',
    });
    expect(found.rows).toEqual([]);
  });
});

describe('the winters a strip shows (wintersOf)', () => {
  const row = (computedAt: number) => ({
    computedForSeason: seasonOf(computedAt),
    computedAt,
    windowSeasons: 4,
    seasonsObserved: [seasonOf(computedAt) - 2],
    memberReportedAt: undefined,
  });
  test('the window the run computed over; its last winter under way at the July boundary, UTC', () => {
    // 23:59:59.999 UTC on 30 June 2026 is winter 2025–26's last instant; a millisecond later is
    // 2026–27's first (the season's rule, D63) — whatever zone the reader is in.
    const lastOfJune = Date.UTC(2026, 6, 1) - 1;
    expect(wintersOf(row(lastOfJune)).map((w) => [w.season, w.underway])).toEqual([
      [2022, false],
      [2023, false],
      [2024, false],
      [2025, true],
    ]);
    const firstOfJuly = Date.UTC(2026, 6, 1);
    expect(wintersOf(row(firstOfJuly)).map((w) => [w.season, w.seen, w.underway])).toEqual([
      [2023, false, false],
      [2024, true, false],
      [2025, false, false],
      [2026, false, true],
    ]);
    // A pattern read a year on: every winter of its window over.
    expect(
      wintersOf({ ...row(firstOfJuly), computedAt: Date.UTC(2027, 6, 1) }).some((w) => w.underway),
    ).toBe(false);
  });
});

describe('a pass lane’s page across many large lakes (rowOf)', () => {
  /**
   * A page of Promotion candidates spans a winter's pins across many lakes, each up to ~0.8 MB whole
   * (its outline). The rows read each lake's small library row, never the lake: two dozen such lakes
   * read whole pass a query's 16 MiB (the harness counts bytes as the backend does), the page doesn't.
   */
  test('reads the library rows, not the lakes', { timeout: 300_000 }, async () => {
    vi.useFakeTimers();
    vi.setSystemTime(JULY_2);
    const t = backend();
    const author = await seedUser(t, 'author');
    const mod = await seedUser(t, 'mod', 'moderator');
    const LAKES = 24;
    // ~0.8 MB of outline: six rings of 7,500 vertices (Convex caps an array at 8,192 items).
    const rings = (at: number) =>
      [0.5, 0.45, 0.4, 0.35, 0.3, 0.25].map((r) => {
        const n = 7_500;
        const out: number[][] = [];
        for (let i = 0; i < n; i++) {
          const a = (2 * Math.PI * i) / n;
          out.push([at + 0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]);
        }
        out.push(out[0] as number[]);
        return out;
      });
    const lakes: Id<'waterBodies'>[] = [];
    for (let i = 0; i < LAKES; i++) {
      const id = await seedBody(t, `Lake ${i}`, i * 2);
      await t.run(async (ctx) => {
        await ctx.db.patch(id, { polygon: { type: 'Polygon', coordinates: rings(i * 2) } });
        await ctx.db.insert('bodyLibraryRows', {
          waterBodyId: id,
          scope: '*',
          lane: 'active',
          standing: 'active',
          name: `Lake ${i}`,
          nameKey: `lake ${i}`,
          aliases: [],
          searchText: `Lake ${i}`,
          bodyClass: 'lakePond',
          classKey: 'lake or pond',
          states: ['NH'],
          statesKey: 'NH',
          areaAsc: 1,
          areaDesc: 1,
          outline: 'catalog',
          hasPutIns: false,
          completeHave: 0,
          completeOf: 8,
          missing: [],
          complete: 'under-8',
          asks: 0,
          asksCapped: false,
          asksWaiting: false,
          reports: 0,
          reportsCapped: false,
          reportsSeason: SEASON,
          everReported: false,
          curated: false,
          intake: false,
          awaitingEnrichment: false,
          changedAsc: 1,
          changedDesc: -1,
          refreshedAt: Date.now(),
        });
      });
      await seedHazard(t, id, author.id, SEASON - 1, i * 2);
      lakes.push(id);
    }
    // The lakes read whole, as the row once did: past the transaction's read.
    await expect(
      t.run(async (ctx) => {
        for (const id of lakes) await ctx.db.get(id);
      }),
    ).rejects.toThrow(/Read too much data/);
    await t.mutation(internal.recurrence.maybeRunRollover, {});
    await drain(t);
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion' });
    expect(page.rows).toHaveLength(LAKES);
    expect(page.rows.map((r) => ('lake' in r ? r.lake : null)).sort()).toEqual(
      lakes.map((_, i) => `Lake ${i}`).sort(),
    );
    expect(page.rows.every((r) => 'can' in r && r.can.promoteCandidate === null)).toBe(true);
  });
});

describe('the tab counts at their edge (GR40)', () => {
  /**
   * Each tab's count is its own query: a pattern row can carry a lake's 2,000 member ids and dates
   * and a 500-vertex shape (~95 kB), and three tabs of 101 such rows read together pass a
   * transaction's 16 MiB read (the harness counts bytes as the backend does). One tab reads under 10.
   */
  test('a tab of 101 of the largest pattern rows reads inside its own transaction', async () => {
    const t = backend();
    const mod = await seedUser(t, 'mod', 'moderator');
    const author = await seedUser(t, 'kate');
    const lake = await seedBody(t, 'Mascoma Lake');
    const pin = await seedHazard(t, lake, author.id, SEASON - 1);
    const feature = await t.run((ctx) =>
      ctx.db.insert('bodyFeatures', {
        waterBodyId: lake,
        type: 'recurring_pressure_ridge',
        geometryKind: 'point_radius',
        geometry: { type: 'Point', coordinates: [0.5, 0.5] },
        radiusMeters: 30,
        bbox: { minLat: 0.4995, minLng: 0.4995, maxLat: 0.5005, maxLng: 0.5005 },
        active: true,
        addedByUserId: mod.id,
        createdAt: Date.now(),
      }),
    );
    const line = Array.from({ length: 500 }, (_, i) => [0.5 + i * 1e-5, 0.5 + (i % 2) * 1e-5]);
    const row = {
      waterBodyId: lake,
      family: 'ridge' as const,
      geometryKind: 'line' as const,
      geometry: { type: 'LineString' as const, coordinates: line },
      bufferMeters: 20,
      bbox: { minLat: 0.5, minLng: 0.5, maxLat: 0.50001, maxLng: 0.505 },
      memberHazardIds: Array.from({ length: 2_000 }, () => pin),
      memberReportedAt: Array.from({ length: 2_000 }, (_, i) => seasonStartMs(SEASON - 1) + i),
      representativeHazardId: pin,
      seasonsObserved: [SEASON - 3, SEASON - 2, SEASON - 1],
      windowSeasons: 4,
      firstReportedDayOfSeasonP25: 180,
      firstReportedDayOfSeasonP75: 200,
      distinctAuthorCount: 1,
      priority: 1,
      publiclyVisible: false,
      computedAt: Date.now(),
      computedForSeason: SEASON,
      // In every capped tab at once, so one set of rows fills all three.
      suppressedAt: Date.now(),
      promotedToFeatureId: feature,
      staleSince: Date.now(),
    };
    for (let batch = 0; batch < 101; batch += 20) {
      await t.run(async (ctx) => {
        for (let i = batch; i < Math.min(batch + 20, 101); i++) {
          await ctx.db.insert('hazardRecurrence', { ...row, priority: i });
        }
      });
    }
    // The three read together, as one query once did, pass the transaction's read.
    await expect(
      t.run(async (ctx) => {
        const rows = ctx.db.query('hazardRecurrence');
        await rows.withIndex('by_suppressed', (q) => q.gt('suppressedAt', 0)).take(101);
        await ctx.db
          .query('hazardRecurrence')
          .withIndex('by_promoted', (q) => q.gt('promotedToFeatureId', '' as Id<'bodyFeatures'>))
          .take(101);
        await ctx.db
          .query('hazardRecurrence')
          .withIndex('by_stale', (q) => q.gt('staleSince', 0))
          .take(101);
      }),
    ).rejects.toThrow(/Read too much data/);
    for (const tab of ['suppressed', 'promoted', 'stale']) {
      expect(await mod.as.query(api.corpusPass.tabCount, { lane: 'recurrence', tab })).toEqual({
        season: null,
        count: 100,
        capped: true,
      });
    }
    // A Recurrence page holds at most 50 of them, whatever it asks (a page of 100 such rows read
    // 10.66 MB on a local backend): the lane's own cap, which the web asks no more than.
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'recurrence',
      tab: 'suppressed',
      pageSize: 100,
    });
    expect(page.rows).toHaveLength(CORPUS_LANE_MAX_PAGE.recurrence as number);
    expect(page.isDone).toBe(false);
  });
});

describe('Promotion candidates’ rows, items and decided tabs (board 4.9)', () => {
  test('a pin left hidden offers Reopen from can, on its tab and its item; Reopen asks it again', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    const openRow = (await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion' })).rows.find(
      (r) => 'hazard' in r && r.hazard === gasPin,
    );
    // An open pin has nothing to reopen: the verb isn't drawn.
    expect(openRow && 'can' in openRow && 'reopenCandidate' in openRow.can).toBe(false);
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: task._id,
      verb: 'leaveHidden',
    });
    const [hidden] = (
      await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion', tab: 'leftHidden' })
    ).rows;
    expect(hidden && 'can' in hidden && hidden.can.reopenCandidate).toBeNull();
    // The other two are the lock's (decided), never offered as allowed.
    expect(hidden && 'can' in hidden && typeof hidden.can.promoteCandidate).toBe('string');
    const item = await mod.as.query(api.corpusTasks.item, {
      ref: hazardRef(gasPin),
      lane: 'promotion',
    });
    expect(item.item && 'can' in item.item && item.item.can.reopenCandidate).toBeNull();
    await mod.as.mutation(api.corpusPass.reopenCorpusTask, { taskId: task._id });
    expect((await taskOf(t, gasPin)).status).toBe('open');
    // A member reads nothing; an author without the capability is refused by the rule's words.
    const member = await seedUser(t, 'member');
    await expect(
      member.as.query(api.corpusTasks.listPage, { lane: 'promotion' }),
    ).rejects.toThrow();
  });

  test('a card draws the pin, its pattern, its season line and its thumbnail', async () => {
    const { t, mod, ridgePin, pattern } = await world();
    await t.run(async (ctx) => {
      await ctx.db.insert('hazardConfirmations', {
        hazardId: ridgePin,
        userId: (await ctx.db.query('profiles').first())?._id as Id<'profiles'>,
        verdict: 'still_there',
        via: 'report_flow',
        createdAt: seasonStartMs(2029) + 200 * DAY,
      });
    });
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion' });
    const card = page.rows.find((r) => 'hazard' in r && r.hazard === ridgePin) as Extract<
      (typeof page.rows)[number],
      { lane: 'promotion' }
    >;
    expect(card).toMatchObject({
      lane: 'promotion',
      lake: 'Ridge Lake',
      town: null,
      type: 'pressure_ridge',
      becomes: 'recurring_pressure_ridge',
      shape: { kind: 'point_radius', radiusMeters: 30, bufferMeters: null },
      confirms: 0,
      gone: 0,
      description: null,
      alsoPattern: { id: pattern._id, seen: 3, window: pattern.windowSeasons },
    });
    expect(card.line).toEqual({
      confirmations: [seasonStartMs(2029) + 200 * DAY],
      healedAt: null,
      capped: false,
    });
    expect(card.thumb[0]?.length).toBeGreaterThan(3);
    expect(card.reported.by?.displayName).toBe('author');
  });

  test('a stretch of shore’s margin of zero is no margin, not one of 0 m', async () => {
    const { t, mod, ridgePin } = await world();
    const shapeAt = async (bufferMeters: number) => {
      await t.run((ctx) => ctx.db.patch(ridgePin, { bufferMeters }));
      const { rows } = await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion' });
      const card = rows.find((r) => 'hazard' in r && r.hazard === ridgePin);
      return card && 'shape' in card ? card.shape : undefined;
    };
    expect(await shapeAt(0)).toMatchObject({ bufferMeters: null });
    expect(await shapeAt(12)).toMatchObject({ bufferMeters: 12 });
  });

  test('the item by the pin’s ref: its winter, its shape whole, every confirmation with who', async () => {
    const { t, mod, gasPin, gas } = await world();
    await seedLandmark(t, gas, 'Bonnie Oaks dock', 5.5);
    const read = await mod.as.query(api.corpusTasks.item, { ref: hazardRef(gasPin) });
    expect(read.item).toMatchObject({
      lane: 'promotion',
      hazard: gasPin,
      season: 2029,
      confirmations: [],
      confirmationsCapped: false,
      nearLandmark: 'Bonnie Oaks dock',
      alsoPattern: null,
    });
  });

  test('Promoted and Left hidden list the season’s tasks decided so', async () => {
    const { t, mod, gasPin, ridgePin } = await world();
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, gasPin))._id,
      verb: 'promote',
      reason: 'bubbles',
    });
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, ridgePin))._id,
      verb: 'leaveHidden',
    });
    const tab = async (name: 'promoted' | 'leftHidden') =>
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion', tab: name })).rows.map(
        (r) => ('hazard' in r ? r.hazard : null),
      );
    expect(await tab('promoted')).toEqual([gasPin]);
    expect(await tab('leftHidden')).toEqual([ridgePin]);
    expect((await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion' })).rows).toEqual([]);
    const count = (lane: 'recurrence' | 'promotion', tab: string) =>
      mod.as.query(api.corpusPass.tabCount, { lane, tab });
    expect(await count('recurrence', 'oneWinter')).toEqual({
      season: SEASON,
      count: 1,
      capped: false,
    });
    for (const tab of ['suppressed', 'promoted', 'stale']) {
      expect(await count('recurrence', tab)).toEqual({ season: SEASON, count: 0, capped: false });
    }
    expect(await count('promotion', 'promoted')).toEqual({
      season: SEASON,
      count: 1,
      capped: false,
    });
    expect(await count('promotion', 'leftHidden')).toEqual({
      season: SEASON,
      count: 1,
      capped: false,
    });
    await expect(count('promotion', 'stale')).rejects.toThrow(PASS_NO_SUCH_TAB);
  });

  test('a pin moved to another lake is found by that lake’s name', async () => {
    const { t, mod, gasPin, ridgePin, gas, ridge } = await world();
    await t.run(async (ctx) => {
      await rebuildBodyLibrary(ctx, gas);
      await rebuildBodyLibrary(ctx, ridge);
    });
    // The library rows came after the opening: the words are stale, the standing isn't. The repair's
    // lap asks the words too, and brings them back.
    const ridgeTask = await taskOf(t, ridgePin);
    expect(await t.run((ctx) => passTaskDrifts(ctx, ridgeTask))).toBe(true);
    expect(await t.run((ctx) => passTaskDrifts(ctx, ridgeTask, { words: false }))).toBe(false);
    await t.mutation(internal.corpusTaskJobs.repairPassOne, { taskId: ridgeTask._id });
    expect((await taskOf(t, ridgePin)).searchText).toMatch(/Ridge/);
    // A body merge moves the pin; the lakes' resync takes its task along (GR35).
    await t.run((ctx) => ctx.db.patch(gasPin, { waterBodyId: ridge }));
    await t.mutation(internal.corpusPass.resyncLakes, {
      lakes: [gas, ridge],
      phase: 0,
      cursor: null,
    });
    await drain(t);
    const task = await taskOf(t, gasPin);
    expect(task.waterBodyId).toBe(ridge);
    const found = await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion', q: 'Ridge' });
    expect(found.rows.map((r) => ('hazard' in r ? r.hazard : null))).toContain(gasPin);
    expect(await t.run((ctx) => passTaskDrifts(ctx, task))).toBe(false);
  });

  test('a ridge drawn as a line is served as the band the map draws, on its card and its item', async () => {
    const { t, mod, gasPin } = await world();
    // Two vertices, ten meters either side: a line, not an area, and not a point.
    await t.run((ctx) =>
      ctx.db.patch(gasPin, {
        geometryKind: 'line',
        geometry: {
          type: 'LineString',
          coordinates: [
            [5.5, 0.5],
            [5.501, 0.5],
          ],
        },
        radiusMeters: undefined,
        bufferMeters: 10,
      }),
    );
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion' });
    const card = page.rows.find((r) => 'hazard' in r && r.hazard === gasPin) as {
      thumb: [number, number][][];
    };
    const read = await mod.as.query(api.corpusTasks.item, { ref: hazardRef(gasPin) });
    const rings = (read.item as unknown as { rings: [number, number][][] }).rings;
    for (const shape of [card.thumb, rings]) {
      const ring = shape[0] ?? [];
      // A closed band round the line (more than its two vertices), spanning both sides of it.
      expect(ring.length).toBeGreaterThan(3);
      const lats = ring.map((p) => p[1]);
      expect(Math.min(...lats)).toBeLessThan(0.5);
      expect(Math.max(...lats)).toBeGreaterThan(0.5);
    }
  });

  test('a search on a decided tab finds only that tab’s tasks', async () => {
    const { t, mod, gasPin, ridgePin, gas, ridge } = await world();
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, gasPin))._id,
      verb: 'promote',
      reason: 'bubbles',
    });
    await mod.as.mutation(api.corpusPass.decideCandidate, {
      taskId: (await taskOf(t, ridgePin))._id,
      verb: 'leaveHidden',
    });
    const search = async (tab: 'promoted' | 'leftHidden', q: string) =>
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'promotion', tab, q })).rows.map((r) =>
        'hazard' in r ? r.hazard : null,
      );
    expect(await search('promoted', gas)).toEqual([gasPin]);
    expect(await search('promoted', ridge)).toEqual([]);
    expect(await search('leftHidden', ridge)).toEqual([ridgePin]);
    expect(await search('leftHidden', gas)).toEqual([]);
  });

  test('past 200 decided, each decided tab’s count and first page are its own decision’s, exact to the cap', async () => {
    const { t, mod, gasPin } = await world();
    const task = await taskOf(t, gasPin);
    // 201 left hidden, decided first, then three promoted: a read of the oldest decided rows,
    // filtered, finds none of the three.
    const clone = (i: number, decision: 'left_hidden' | 'promoted', decidedAt: number) => {
      const { _id, _creationTime, ...rest } = task;
      return {
        ...rest,
        key: `${task.key}:clone:${i}`,
        status: 'decided' as const,
        decision,
        decidedAt,
      };
    };
    for (let batch = 0; batch < 201; batch += 50) {
      await t.run(async (ctx) => {
        for (let i = batch; i < Math.min(batch + 50, 201); i++) {
          await ctx.db.insert('corpusTasks', clone(i, 'left_hidden', JULY_2 + i));
        }
      });
    }
    const promoted = await t.run(async (ctx) => {
      const ids: Id<'corpusTasks'>[] = [];
      for (let i = 0; i < 3; i++) {
        ids.push(
          await ctx.db.insert('corpusTasks', clone(300 + i, 'promoted', JULY_2 + 1_000 + i)),
        );
      }
      return ids;
    });
    const count = (tab: 'promoted' | 'leftHidden') =>
      mod.as.query(api.corpusPass.tabCount, { lane: 'promotion', tab });
    expect(await count('promoted')).toEqual({ season: SEASON, count: 3, capped: false });
    expect(await count('leftHidden')).toEqual({ season: SEASON, count: 100, capped: true });
    const tasksOfPage = await t.run((ctx) =>
      promotionTabTasks({ ctx } as never, {
        tab: 'promoted',
        cursor: null,
        endCursor: null,
        pageSize: 2,
      }),
    );
    // Newest decision first, the page full of the tab's own rows.
    expect(tasksOfPage.tasks.map((x) => x._id)).toEqual([promoted[2], promoted[1]]);
    expect(tasksOfPage.isDone).toBe(false);
  });
});
