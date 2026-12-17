/**
 * **The Corpus tasks' reads** (B01-7a, `corpusTasks.ts`): the lanes' exact counts, a lane's page
 * (each tab, the decided tab, the `endCursor` chain, the search and its bound) and one task's item
 * (by every ref, each lane's facts present and not recorded), on tasks filed through the real
 * writer (`lib/corpusTasks.ts`).
 *
 * `can` is S2's rule (`lib/corpusRules.ts`), and every case reads the real one but one: the case for
 * a body merged away or removed since its decision stands it in by a marker, because the real rule
 * answers a decided task by its lock before it looks at the body, and that case proves which body
 * the read hands it. The cases at the end check `can` against the real rule on every row and item.
 */

import { NEIGHBOR_TESTED, SQM_PER_ACRE } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { api } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { NO_SUCH_TAB, SEARCH_SCAN } from './corpusTasks';
import { DELETION_PENDING_MESSAGE } from './lib/auth';
import * as rules from './lib/corpusRules';
import { settleReason, syncBodyTasks, TASK_LEFT } from './lib/corpusTasks';
import { ATTACHED_CAP, NAMESAKES_CAP, taskLaneItemOf, taskRowOf } from './lib/corpusTaskViews';
import schema from './schema';

const real = vi.hoisted(() => ({ corpusCan: null as unknown }));
vi.mock('./lib/corpusRules', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/corpusRules')>();
  real.corpusCan = actual.corpusCan;
  return { ...actual, corpusCan: vi.fn(actual.corpusCan) };
});

/**
 * A marker in the rule's place, naming the task and the body's state, so a case can see which task
 * and body the read asked the rule about.
 */
const useMarker = () =>
  vi.mocked(rules.corpusCan).mockImplementation(async (_ctx, _viewer, task, body) => ({
    pickName: `asked about ${task._id} on ${body?.removedAt ? 'removed' : (body?.mergedIntoId ?? 'live')}`,
  }));

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
const NOW = Date.UTC(2026, 10, 24, 12);
const ac = (acres: number) => acres * SQM_PER_ACRE;

const SQUARE: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [-72, 44],
      [-72, 44.01],
      [-71.99, 44.01],
      [-71.99, 44],
      [-72, 44],
    ],
  ],
};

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

async function person(t: T, name: string, role: 'member' | 'moderator' | 'admin' = 'moderator') {
  const subject = `clerk_${name.replace(/\W/g, '')}`;
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: name,
      username: name.toLowerCase().replace(/\W/g, ''),
      driveTimePrefMinutes: 60,
      profileVisibility: 'public',
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active',
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const NAME_CLAIMS = [
  { source: 'nhd' as const, value: 'The Basin', sources: ['nhd' as const, '3dhp' as const] },
  { source: 'osm' as const, value: 'Lake Auburn' },
];

/** A body with an intake reason, its library row, and its tasks filed by the real writer. */
async function lake(
  t: T,
  extra: Partial<Doc<'waterBodies'>> = {},
  opts: { library?: boolean; at?: number } = {},
): Promise<Id<'waterBodies'>> {
  return t.run(async (ctx) => {
    const fields = {
      name: 'The Basin',
      searchText: 'The Basin Lake Auburn',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: SQUARE,
      bbox: { minLat: 44, minLng: -72, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44.005, lng: -71.995 },
      surfaceAreaSqM: ac(2263),
      dedupStatus: 'clean' as const,
      createdAt: NOW,
      displayScore: 0.6,
      states: ['ME'],
      nameClaims: NAME_CLAIMS,
      reviewReasons: ['name-conflict' as const],
      reviewReason: 'name-conflict' as const,
      ...extra,
    };
    const id = await ctx.db.insert('waterBodies', fields);
    if (opts.library !== false) await libraryRow(ctx, id, fields.name, fields.osmId);
    await syncBodyTasks(ctx, id, { now: opts.at ?? NOW });
    return id;
  });
}

type Ctx = Parameters<Parameters<T['run']>[0]>[0];

async function libraryRow(ctx: Ctx, waterBodyId: Id<'waterBodies'>, name: string, osmId?: string) {
  await ctx.db.insert('bodyLibraryRows', {
    waterBodyId,
    scope: '*',
    lane: 'active',
    standing: 'active',
    name,
    nameKey: name.trim().toLocaleLowerCase('en-US'),
    aliases: [],
    searchText: [name, waterBodyId, osmId ?? ''].join('\n'),
    bodyClass: 'lakePond',
    classKey: 'lake or pond',
    states: ['ME'],
    statesKey: 'ME',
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
    reportsSeason: 2026,
    everReported: false,
    curated: false,
    intake: true,
    awaitingEnrichment: false,
    changedAsc: 1,
    changedDesc: -1,
    refreshedAt: NOW,
  });
}

const tasksOf = (t: T, id: Id<'waterBodies'>) =>
  t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_body_status', (q) => q.eq('waterBodyId', id))
      .collect(),
  );

async function taskOf(t: T, id: Id<'waterBodies'>, status: Doc<'corpusTasks'>['status'] = 'open') {
  const task = (await tasksOf(t, id)).find((x) => x.status === status);
  if (!task) throw new Error(`no ${status} task`);
  return task;
}

/** Settle the body's open task in `lane` through the real writer, as `by` at `at`. */
async function decide(
  t: T,
  id: Id<'waterBodies'>,
  by: Id<'profiles'>,
  at: number,
  lane: Doc<'corpusTasks'>['lane'] = 'nameConflicts',
) {
  const task = (await tasksOf(t, id)).find((x) => x.status === 'open' && x.lane === lane);
  if (!task) throw new Error('no open task to decide');
  return t.run(async (ctx) => {
    const actionId = await ctx.db.insert('moderationActions', {
      actorId: by,
      action: 'settle_review_reason',
      targetType: 'waterbody',
      targetId: id,
      reason: 'Settled from its lane.',
      createdAt: at,
    });
    await settleReason(ctx, { task, decision: 'kept', actionId, actorId: by }, { now: at });
    return { taskId: task._id, actionId };
  });
}

const backfillDone = (t: T) =>
  t.run((ctx) =>
    ctx.db.insert('corpusTaskJobRuns', {
      job: 'backfill',
      phase: 'done',
      cursor: null,
      done: true,
      startedAt: NOW,
      updatedAt: NOW,
    }),
  );

/** Every lane read answered at once, for a before-and-after comparison. */
async function everything(as: Awaited<ReturnType<typeof person>>['as'], ids: Id<'waterBodies'>[]) {
  const out: unknown[] = [await as.query(api.corpusTasks.lanes, { now: NOW })];
  for (const lane of ['nameConflicts', 'classConflicts'] as const) {
    out.push(await as.query(api.corpusTasks.listPage, { lane, now: NOW }));
    out.push(await as.query(api.corpusTasks.listPage, { lane, tab: 'decided', now: NOW }));
    for (const id of ids)
      out.push(await as.query(api.corpusTasks.item, { ref: `body:${id}`, lane }));
  }
  return out;
}

beforeEach(() => {
  vi.mocked(rules.corpusCan)
    .mockReset()
    .mockImplementation(real.corpusCan as typeof rules.corpusCan);
});

// ── The gate ──────────────────────────────────────────────────────────────────────────────────────────

test('every read is gated corpus.read: a member is refused, a moderator reads', async () => {
  const t = harness();
  const member = await person(t, 'Member Example', 'member');
  const mod = await person(t, 'Casey Example');
  await expect(member.as.query(api.corpusTasks.lanes, { now: NOW })).rejects.toThrow();
  await expect(
    member.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', now: NOW }),
  ).rejects.toThrow();
  await expect(member.as.query(api.corpusTasks.item, { ref: 'x', now: NOW })).rejects.toThrow();
  await expect(t.query(api.corpusTasks.lanes, { now: NOW })).rejects.toThrow();
  expect((await mod.as.query(api.corpusTasks.lanes, { now: NOW })).pending).toBe(true);
});

// ── lanes ──────────────────────────────────────────────────────────────────────────────────────────────

describe('lanes', () => {
  test('counts exactly past fifty, per lane and per tab, and says pending until the backfill is done', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    // 55 name conflicts, 'The Basin' / 'Lake Auburn' (different); 3 one letter apart.
    for (let i = 0; i < 55; i++) await lake(t, {}, { library: false });
    for (let i = 0; i < 3; i++) {
      await lake(
        t,
        {
          name: 'Tuttle Pond',
          nameClaims: [
            { source: 'nhd', value: 'Tuttle Pond' },
            { source: 'osm', value: 'Turtle Pond' },
          ],
        },
        { library: false },
      );
    }
    // Class conflicts: 2 with claims (wetland and lake), 1 imported before its claims.
    const cls = {
      reviewReasons: ['class-conflict' as const],
      reviewReason: 'class-conflict' as const,
    };
    const claims = [
      { source: 'nhd' as const, value: 'wetland' as const },
      { source: 'osm' as const, value: 'lakePond' as const },
    ];
    await lake(t, { ...cls, classClaims: claims }, { library: false });
    await lake(t, { ...cls, classClaims: claims }, { library: false });
    await lake(t, cls, { library: false });

    const read = await mod.as.query(api.corpusTasks.lanes, { now: NOW });
    expect(read).toEqual({
      lanes: {
        nameConflicts: { open: 58, facets: { different: 55, oneLetter: 3, qualifier: 0 } },
        // `notRecorded` reads under All only: counted in `open`, never as a tab.
        classConflicts: { open: 3, facets: { wetlandOrLake: 2, otherPairs: 0 } },
        // B01-7b's lanes are counted from the seams on, and nothing files in them yet.
        duplicates: { open: 0, facets: { nearCertain: 0, suspected: 0, catalogTwice: 0 } },
        orphanBays: { open: 0, facets: { partlyInside: 0, outsideEverything: 0 } },
        // B01-7c's: a re-fit's two tabs; Place names' count alone (its tabs are statuses, GR23).
        chordRefits: { open: 0, facets: { heldBack: 0, appliedUnseen: 0 } },
        placeNames: { open: 0, facets: {} },
        // B01-7d's: Recurrence's one facet (two or more winters); Promotion's none; Known features'
        // a record read from its own table (S9's: none counted before then).
        recurrence: { open: 0, facets: { twoOrMore: 0 } },
        promotion: { open: 0, facets: {} },
        knownFeatures: { open: 0, facets: {}, bodies: 0 },
      },
      // The season's pass (B01-7d, GR38): none on a deployment that never ran one, outside a window.
      pass: expect.objectContaining({ show: 'hidden', computedAt: null, skippedBodies: 0 }),
      pending: true,
    });
    await backfillDone(t);
    expect((await mod.as.query(api.corpusTasks.lanes, { now: NOW })).pending).toBe(false);

    // A decision moves the counts at once.
    const one = (await t.run((ctx) => ctx.db.query('waterBodies').first()))
      ?._id as Id<'waterBodies'>;
    await decide(t, one, mod.id, NOW + 1);
    expect((await mod.as.query(api.corpusTasks.lanes, { now: NOW })).lanes.nameConflicts.open).toBe(
      57,
    );
  });
});

describe('pending', () => {
  test('stays true while a backfill failure is owed, on every read, though the backfill run is done', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t);
    await backfillDone(t);
    const pendings = async () => [
      (await mod.as.query(api.corpusTasks.lanes, { now: NOW })).pending,
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', now: NOW })).pending,
      (await mod.as.query(api.corpusTasks.item, { ref: `body:${id}`, now: NOW })).pending,
    ];
    expect(await pendings()).toEqual([false, false, false]);
    const failure = await t.run((ctx) =>
      ctx.db.insert('jobFailures', {
        job: 'corpusTaskBackfill',
        key: id,
        attempts: 3,
        errorClass: 'Error',
        firstFailedAt: NOW,
        lastFailedAt: NOW,
        parkedAt: NOW,
      }),
    );
    expect(await pendings()).toEqual([true, true, true]);
    await t.run((ctx) => ctx.db.delete(failure));
    expect(await pendings()).toEqual([false, false, false]);
  });
});

// ── listPage ───────────────────────────────────────────────────────────────────────────────────────────

describe('listPage', () => {
  test('ranks by prominence, pins a page to its endCursor, and a decision on page one moves nothing on page two', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const ids: Id<'waterBodies'>[] = [];
    for (let i = 0; i < 6; i++)
      ids.push(await lake(t, { name: `Pond ${i}`, displayScore: 1 - i / 10 }));
    const args = { lane: 'nameConflicts' as const, pageSize: 2, now: NOW };
    const one = await mod.as.query(api.corpusTasks.listPage, args);
    expect(one.rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['Pond 0', 'Pond 1']);
    expect(one.isDone).toBe(false);
    const two = await mod.as.query(api.corpusTasks.listPage, {
      ...args,
      cursor: one.continueCursor,
    });
    expect(two.rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['Pond 2', 'Pond 3']);

    await decide(t, ids[0] as Id<'waterBodies'>, mod.id, NOW + 1);
    const again = await mod.as.query(api.corpusTasks.listPage, {
      ...args,
      cursor: one.continueCursor,
      endCursor: two.continueCursor,
    });
    expect(again.rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['Pond 2', 'Pond 3']);
    // Page one, read fresh, has lost its decided row.
    const fresh = await mod.as.query(api.corpusTasks.listPage, args);
    expect(fresh.rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['Pond 1', 'Pond 2']);

    // A decision inside page two shrinks it in place: the pinned page never pulls Pond 4 up.
    await decide(t, ids[2] as Id<'waterBodies'>, mod.id, NOW + 2);
    const pinned = await mod.as.query(api.corpusTasks.listPage, {
      ...args,
      cursor: one.continueCursor,
      endCursor: two.continueCursor,
    });
    expect(pinned.rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['Pond 3']);
    expect(pinned.continueCursor).toBe(two.continueCursor);
  });

  test('each tab: All holds every open task (notRecorded too), a facet its own, notRecorded is no tab', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const cls = {
      reviewReasons: ['class-conflict' as const],
      reviewReason: 'class-conflict' as const,
    };
    await lake(t, {
      ...cls,
      name: 'Bog A',
      displayScore: 0.9,
      classClaims: [
        { source: 'nhd', value: 'wetland', token: 'nhd:fcode=46600', areaSqM: ac(7) },
        { source: 'osm', value: 'lakePond', token: 'osm:water=pond' },
      ],
    });
    await lake(t, {
      ...cls,
      name: 'Res B',
      displayScore: 0.8,
      classClaims: [
        { source: 'nhd', value: 'reservoir' },
        { source: 'osm', value: 'river' },
      ],
    });
    await lake(t, { ...cls, name: 'Old C', displayScore: 0.7 });
    const page = (tab?: string) =>
      mod.as.query(api.corpusTasks.listPage, {
        lane: 'classConflicts',
        ...(tab ? { tab } : {}),
        now: NOW,
      });

    const all = await page();
    expect(all.rows.map(taskRowOf).map((r) => [r.body.name, r.facet])).toEqual([
      ['Bog A', 'wetlandOrLake'],
      ['Res B', 'otherPairs'],
      ['Old C', 'notRecorded'],
    ]);
    expect((await page('all')).rows).toHaveLength(3);
    expect((await page('wetlandOrLake')).rows.map(taskRowOf).map((r) => r.body.name)).toEqual([
      'Bog A',
    ]);
    expect((await page('otherPairs')).rows.map(taskRowOf).map((r) => r.body.name)).toEqual([
      'Res B',
    ]);
    await expect(page('notRecorded')).rejects.toThrow(NO_SUCH_TAB);
    await expect(page('different')).rejects.toThrow(NO_SUCH_TAB);

    // A row's class claims, as stored, or `null` when not recorded.
    const [bog, res, old] = all.rows;
    expect(bog?.lane === 'classConflicts' && bog.claims).toEqual([
      { source: 'nhd', cls: 'wetland', token: 'nhd:fcode=46600', acres: 7 },
      { source: 'osm', cls: 'lakePond', token: 'osm:water=pond', acres: null },
    ]);
    expect(res?.lane === 'classConflicts' && res.claims?.[0]?.token).toBeNull();
    expect(old?.lane === 'classConflicts' && old.claims).toBeNull();
  });

  test("a class row's consequence line is the ladder's own rule over its claims, null where none", async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const cls = {
      reviewReasons: ['class-conflict' as const],
      reviewReason: 'class-conflict' as const,
    };
    const wet = (extra: Partial<Doc<'waterBodies'>>) =>
      lake(t, {
        ...cls,
        classClaims: [
          { source: 'nhd', value: 'wetland' },
          { source: 'osm', value: 'lakePond' },
        ],
        ...extra,
      });
    // Groton's: unnamed, 5 ac — refused as a wetland.
    const groton = await wet({ name: '', surfaceAreaSqM: ac(5), displayScore: 0.9 });
    // The area the size rules read is the catalog's, as the prune's: 70 ac drawn, 7 ac at source.
    const drawn = await wet({
      name: '',
      surfaceAreaSqM: ac(70),
      sourceAreaSqM: ac(7),
      displayScore: 0.85,
    });
    // Rand Cove: a bay to OSM — it waits for a parent.
    const rand = await lake(t, {
      ...cls,
      name: 'Rand Cove',
      surfaceAreaSqM: ac(22),
      displayScore: 0.8,
      classClaims: [
        { source: 'nhd', value: 'lakePond' },
        { source: 'osm', value: 'bay' },
      ],
    });
    // Named and large: every claimed class keeps it — no line. Not recorded: no line.
    const bog = await wet({ name: 'Bog Pond', displayScore: 0.7 });
    const old = await lake(t, { ...cls, name: '', surfaceAreaSqM: ac(5), displayScore: 0.6 });

    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'classConflicts', now: NOW });
    const line = (id: Id<'waterBodies'>) => {
      const row = page.rows.map(taskRowOf).find((r) => r.body.id === id);
      if (row?.lane !== 'classConflicts') throw new Error('expected a Classes row');
      return row.consequence;
    };
    expect(line(groton)).toEqual({ kind: 'leaves', cls: 'wetland', words: 'Refused if a wetland' });
    expect(line(drawn)?.kind).toBe('leaves');
    expect(line(rand)).toEqual({
      kind: 'waitsForParent',
      cls: 'bay',
      words: 'Waits for a parent if a bay',
    });
    expect(line(bog)).toBeNull();
    expect(line(old)).toBeNull();

    // One rule: the row's kind is the item's rung for the class it names.
    for (const id of [groton, drawn, rand]) {
      const { item } = await mod.as.query(api.corpusTasks.item, {
        ref: `body:${id}`,
        lane: 'classConflicts',
      });
      if (item?.lane !== 'classConflicts') throw new Error('expected the Classes item');
      const said = line(id);
      expect(item.ladder.find((r) => r.cls === said?.cls)?.consequence.kind).toBe(said?.kind);
    }
  });

  test("a row's labels: the body as stored, its place, acres, the other name, can and decided", async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t, { states: ['NH', 'VT'] });
    await lake(t, { name: 'Lake Auburn', displayScore: 0.1 });
    // The places computed by today's rule: the lead town and its state.
    await t.run(async (ctx) => {
      const { PLACES_RULE } = await import('./lib/bodyGeo');
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: id,
        computedAt: NOW,
        placesRule: PLACES_RULE,
        towns: ['Auburn'],
        townStates: ['ME'],
      });
    });
    const page = await mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', now: NOW });
    const [row, other] = page.rows.map(taskRowOf);
    const task = await taskOf(t, id);
    expect(row).toEqual({
      taskId: task._id,
      facet: 'different',
      filedAt: NOW,
      body: { id, name: 'The Basin', place: 'Auburn, ME', cls: 'lakePond', acres: 2263 },
      // The real rule: a moderator may pick or keep an open task's name.
      can: { pickName: null, keepName: null },
      decided: null,
      lane: 'nameConflicts',
      shown: 'The Basin',
      other: 'Lake Auburn',
    });
    // No places computed: the body's states. The other name is the best-ranked one that differs.
    expect(other?.body.place).toBe('ME');
    expect(other?.lane === 'nameConflicts' && other.other).toBe('The Basin');

    const by = await person(t, 'Riley Example');
    await decide(t, id, by.id, NOW + 5);
    const decided = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'nameConflicts',
      tab: 'decided',
      now: NOW,
    });
    expect(decided.rows[0]?.decided).toEqual({
      at: NOW + 5,
      by: { userId: by.id, displayName: 'Riley Example' },
      decision: 'kept',
      actionId: expect.any(String),
      byMe: false,
    });
    // The lock, as the real rule says it: both verbs refused with the decider's sentence.
    const lock = decided.rows[0]?.can;
    expect(lock?.pickName).toMatch(/^Decided by Riley Example/);
    expect(lock?.keepName).toBe(lock?.pickName);
    expect(
      (
        await by.as.query(api.corpusTasks.listPage, {
          lane: 'nameConflicts',
          tab: 'decided',
          now: NOW,
        })
      ).rows[0]?.decided?.byMe,
    ).toBe(true);
  });

  test('decided: newest first, never an open or a left task, and a task whose body is gone is not drawn', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const a = await lake(t, { name: 'A' });
    const b = await lake(t, { name: 'B' });
    const c = await lake(t, { name: 'C' });
    const d = await lake(t, { name: 'D' });
    await decide(t, a, mod.id, NOW + 1);
    await decide(t, b, mod.id, NOW + 3);
    await decide(t, c, mod.id, NOW + 2);
    // D's question goes away with no decision: it leaves.
    await t.run(async (ctx) => {
      await ctx.db.patch(d, { reviewReasons: undefined, reviewReason: undefined });
      await syncBodyTasks(ctx, d, { now: NOW + 4 });
    });
    expect((await taskOf(t, d, 'left')).leftBecause).toBe('notAsserted');
    const read = () =>
      mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', tab: 'decided', now: NOW });
    expect((await read()).rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['B', 'C', 'A']);
    expect(
      (await mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', now: NOW })).rows,
    ).toEqual([]);
    // C deleted outright after its decision: its row is not drawn.
    await t.run((ctx) => ctx.db.delete(c));
    expect((await read()).rows.map(taskRowOf).map((r) => r.body.name)).toEqual(['B', 'A']);
  });

  test('q finds the body by name, by our id and by its catalog id, within the lane and tab', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const basin = await lake(t, { osmId: 'way/150404999', externalId: 'way/150404999' });
    const other = await lake(t, {
      name: 'Sabattus Pond',
      displayScore: 0.2,
      nameClaims: [
        { source: 'nhd', value: 'Sabattus Pond' },
        { source: 'osm', value: 'Lake Sabattus' },
      ],
    });
    // A body that matches but holds no task.
    await lake(t, {
      name: 'Basin Brook Reservoir',
      reviewReasons: undefined,
      reviewReason: undefined,
    });
    const find = (q: string, tab?: string) =>
      mod.as.query(api.corpusTasks.listPage, {
        lane: 'nameConflicts',
        q,
        ...(tab ? { tab } : {}),
        now: NOW,
      });
    for (const q of ['Basin', basin as string, 'way/150404999']) {
      const page = await find(q);
      expect(
        page.rows.map(taskRowOf).map((r) => r.body.id),
        q,
      ).toEqual([basin]);
      expect(page.isDone).toBe(true);
      expect(page.scanBudgetSpent).toBe(false);
    }
    expect((await find('Sabattus')).rows.map(taskRowOf).map((r) => r.body.id)).toEqual([other]);
    // By the other name too: OSM's "Lake Auburn" finds the body shown as NHD's "The Basin".
    expect((await find('Auburn')).rows.map(taskRowOf).map((r) => r.body.id)).toEqual([basin]);
    // Within its tab: two different names, never one letter apart.
    expect((await find('Basin', 'different')).rows.map(taskRowOf).map((r) => r.body.id)).toEqual([
      basin,
    ]);
    expect((await find('Basin', 'oneLetter')).rows).toEqual([]);
    // Within the tab: the decided tab holds no open task.
    expect((await find('Basin', 'decided')).rows).toEqual([]);
    await decide(t, basin, mod.id, NOW + 1);
    expect((await find('Basin', 'decided')).rows.map(taskRowOf).map((r) => r.body.id)).toEqual([
      basin,
    ]);
    expect((await find('Basin')).rows).toEqual([]);
    // Another lane's tasks are never a match.
    expect(
      (
        await mod.as.query(api.corpusTasks.listPage, {
          lane: 'classConflicts',
          q: 'Sabattus',
          now: NOW,
        })
      ).rows,
    ).toEqual([]);
    // Under two characters is no search: the lane's page.
    expect((await find('S')).rows).toHaveLength(1);
    // A search is one page: a later page reads nothing.
    expect(
      (
        await mod.as.query(api.corpusTasks.listPage, {
          lane: 'nameConflicts',
          q: 'Sabattus',
          cursor: 'past',
          now: NOW,
        })
      ).rows,
    ).toEqual([]);
  });

  test("q on the decided tab lists a body's decisions newest first, a question decided twice in both", async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t, { name: 'Echo Pond' });
    const first = await decide(t, id, mod.id, NOW + 10);
    // Asked again on new evidence, and decided again.
    await t.run(async (ctx) => {
      await ctx.db.patch(id, {
        reviewReasons: ['name-conflict'],
        reviewReason: 'name-conflict',
        nameClaims: [...NAME_CLAIMS, { source: 'gnis', value: 'Basin Pond' }],
      });
      await syncBodyTasks(ctx, id, { now: NOW + 20 });
    });
    const second = await decide(t, id, mod.id, NOW + 30);
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'nameConflicts',
      tab: 'decided',
      q: 'Echo',
      now: NOW + 40,
    });
    expect(page.rows.map(taskRowOf).map((r) => r.taskId)).toEqual([second.taskId, first.taskId]);
    expect(page.scanBudgetSpent).toBe(false);
  });

  test('q is bounded: past the page or the scan it says scanBudgetSpent', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    for (let i = 0; i < 3; i++) await lake(t, { name: `Echo Pond ${i}` });
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'nameConflicts',
      q: 'Echo',
      pageSize: 2,
      now: NOW,
    });
    expect(page.rows).toHaveLength(2);
    expect(page.scanBudgetSpent).toBe(true);

    // More of the lane's tasks match than the scan reads: the search is cut, and says so.
    for (let i = 0; i <= SEARCH_SCAN; i++) {
      await lake(t, { name: `Zulu Lake ${i}`, nameClaims: [{ source: 'nhd', value: 'Zulu' }] });
    }
    const spent = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'nameConflicts',
      q: 'Zulu',
      pageSize: 200,
      now: NOW,
    });
    expect(spent.rows).toHaveLength(SEARCH_SCAN);
    expect(spent.scanBudgetSpent).toBe(true);
  });

  test('q reads within the lane: a tasked body is found among 150 untasked bodies of its name', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const mud = (i: number) => [
      { source: 'nhd' as const, value: 'Mud Pond' },
      { source: 'osm' as const, value: `Mud Pond (${i})` },
    ];
    // 150 bodies named Mud Pond with no question, each its library row: more than the library
    // search reads, and every one ranks with the two that are asked about.
    await t.run(async (ctx) => {
      for (let i = 0; i < 150; i++) {
        const id = await ctx.db.insert('waterBodies', {
          name: 'Mud Pond',
          searchText: 'Mud Pond',
          type: 'lakePond',
          source: 'osm',
          polygon: SQUARE,
          bbox: { minLat: 44, minLng: -72, maxLat: 44.01, maxLng: -71.99 },
          centroid: { lat: 44.005, lng: -71.995 },
          dedupStatus: 'clean',
          createdAt: NOW,
          nameClaims: mud(i),
        });
        await libraryRow(ctx, id, 'Mud Pond');
      }
    });
    const asked = [
      await lake(t, { name: 'Mud Pond', nameClaims: mud(900) }),
      await lake(t, { name: 'Mud Pond', nameClaims: mud(901), displayScore: 0.3 }),
    ];
    const page = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'nameConflicts',
      q: 'Mud Pond',
      now: NOW,
    });
    expect(
      page.rows
        .map(taskRowOf)
        .map((r) => r.body.id)
        .sort(),
    ).toEqual([...asked].sort());
    expect(page.scanBudgetSpent).toBe(false);
    // The Classes lane asks nothing of them.
    const classes = await mod.as.query(api.corpusTasks.listPage, {
      lane: 'classConflicts',
      q: 'Mud Pond',
      now: NOW,
    });
    expect(classes.rows).toEqual([]);
  });

  test('a task filed before its search text is found by id, and by name once its sync writes it', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t, { osmId: 'way/7' });
    // As written before the field: no search text on the open task.
    await t.run(async (ctx) => {
      const task = await ctx.db
        .query('corpusTasks')
        .withIndex('by_body_status', (q) => q.eq('waterBodyId', id).eq('status', 'open'))
        .first();
      if (task) await ctx.db.patch(task._id, { searchText: undefined });
    });
    const find = async (q: string) =>
      (
        await mod.as.query(api.corpusTasks.listPage, { lane: 'nameConflicts', q, now: NOW })
      ).rows.map(taskRowOf);
    expect((await find('Basin')).map((r) => r.body.id)).toEqual([]);
    expect((await find('way/7')).map((r) => r.body.id)).toEqual([id]);
    // The sync (the backfill's, the drift repair's) refreshes it.
    await t.run((ctx) => syncBodyTasks(ctx, id, { now: NOW + 1 }));
    expect((await find('Basin')).map((r) => r.body.id)).toEqual([id]);
  });
});

// ── item ────────────────────────────────────────────────────────────────────────────────────────────────

describe('item', () => {
  test('by task id and by body: with and without lane; No such task; a left task; pending', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t, {
      reviewReasons: ['class-conflict', 'name-conflict'],
      reviewReason: 'class-conflict',
    });
    const tasks = await tasksOf(t, id);
    const names = tasks.find((x) => x.lane === 'nameConflicts') as Doc<'corpusTasks'>;
    const classes = tasks.find((x) => x.lane === 'classConflicts') as Doc<'corpusTasks'>;
    const read = (ref: string, lane?: 'nameConflicts' | 'classConflicts') =>
      mod.as.query(api.corpusTasks.item, { ref, ...(lane ? { lane } : {}), now: NOW });

    expect(taskLaneItemOf((await read(names._id)).item)?.taskId).toBe(names._id);
    expect(taskLaneItemOf((await read(` ${classes._id} `)).item)?.taskId).toBe(classes._id);
    expect(taskLaneItemOf((await read(`body:${id}`, 'classConflicts')).item)?.taskId).toBe(
      classes._id,
    );
    expect((await read(`body:${id}`, 'nameConflicts')).item?.lane).toBe('nameConflicts');
    // No lane: the body's task in lane order.
    expect((await read(`body:${id}`)).item?.lane).toBe('nameConflicts');
    for (const ref of ['nonsense', 'body:nonsense', `flag:${id}`, '']) {
      expect(await read(ref)).toEqual({ item: null, pending: true });
    }
    await backfillDone(t);
    expect((await read('nonsense')).pending).toBe(false);

    // The class question leaves (the campaign dropped it): by id and by body, no such task.
    await t.run(async (ctx) => {
      await ctx.db.patch(id, { reviewReasons: ['name-conflict'], reviewReason: 'name-conflict' });
      await syncBodyTasks(ctx, id, { now: NOW + 1 });
    });
    expect((await read(classes._id)).item).toBeNull();
    expect((await read(`body:${id}`, 'classConflicts')).item).toBeNull();
  });

  test('body: resolves to the latest decision once nothing is open, so the lock opens', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t);
    const { taskId, actionId } = await decide(t, id, mod.id, NOW + 9);
    const { item } = await mod.as.query(api.corpusTasks.item, {
      ref: `body:${id}`,
      lane: 'nameConflicts',
    });
    expect(taskLaneItemOf(item)?.taskId).toBe(taskId);
    expect(item?.decided).toEqual({
      at: NOW + 9,
      by: { userId: mod.id, displayName: 'Casey Example' },
      decision: 'kept',
      actionId,
      byMe: true,
    });
  });

  test('a body merged away or removed since its decision still reads, and can is asked with it', async () => {
    useMarker();
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const survivor = await lake(t, {
      name: 'Lake Auburn',
      reviewReasons: undefined,
      reviewReason: undefined,
    });
    const merged = await lake(t);
    const removed = await lake(t, { name: 'Gone Pond' });
    const m = await decide(t, merged, mod.id, NOW + 1);
    const r = await decide(t, removed, mod.id, NOW + 2);
    await t.run(async (ctx) => {
      await ctx.db.patch(merged, { mergedIntoId: survivor, dedupStatus: 'merged' });
      await ctx.db.patch(removed, { removedAt: NOW + 3 });
    });
    const one = taskLaneItemOf((await mod.as.query(api.corpusTasks.item, { ref: m.taskId })).item);
    expect(one?.body.id).toBe(merged);
    expect(one?.can).toEqual({ pickName: `asked about ${m.taskId} on ${survivor}` });
    const two = taskLaneItemOf((await mod.as.query(api.corpusTasks.item, { ref: r.taskId })).item);
    expect(two?.body.name).toBe('Gone Pond');
    expect(two?.can).toEqual({ pickName: `asked about ${r.taskId} on removed` });
    // Deleted outright: nothing to draw.
    await t.run((ctx) => ctx.db.delete(removed));
    expect((await mod.as.query(api.corpusTasks.item, { ref: r.taskId })).item).toBeNull();
  });

  test("the Names item: each claim's catalogs, recorded or not, rank words, namesakes, the split", async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t, {
      nameClaims: [
        // A moderator's own claim on a catalog's spelling: the catalog's claim is the evidence.
        { source: 'user', value: 'The Basin' },
        { source: 'osm', value: 'Lake Auburn' },
        { source: 'nhd', value: 'The Basin', sources: ['nhd', '3dhp'] },
        { source: 'user', value: 'Auburn Water' },
      ],
    });
    // 51 other bodies named 'Lake Auburn' in the library, one named 'The Basin'.
    await t.run(async (ctx) => {
      for (let i = 0; i <= NAMESAKES_CAP + 1; i++) await libraryRow(ctx, id, 'placeholder');
    });
    await t.run(async (ctx) => {
      const rows = await ctx.db.query('bodyLibraryRows').collect();
      const others = rows.filter((row) => row.name === 'placeholder');
      for (const [i, row] of others.entries()) {
        const otherId = await ctx.db.insert('waterBodies', {
          name: 'Lake Auburn',
          searchText: 'Lake Auburn',
          type: 'lakePond',
          source: 'osm',
          polygon: SQUARE,
          bbox: { minLat: 44, minLng: -72, maxLat: 44.01, maxLng: -71.99 },
          centroid: { lat: 44.005, lng: -71.995 },
          dedupStatus: 'clean',
          createdAt: NOW,
        });
        const name = i === 0 ? 'The Basin' : 'Lake Auburn';
        await ctx.db.patch(row._id, { waterBodyId: otherId, name, nameKey: name.toLowerCase() });
      }
    });
    const { item } = await mod.as.query(api.corpusTasks.item, {
      ref: `body:${id}`,
      lane: 'nameConflicts',
    });
    if (item?.lane !== 'nameConflicts') throw new Error('expected the Names item');
    expect(item.split).toBe('different');
    expect(item.names).toEqual([
      {
        value: 'The Basin',
        sources: ['nhd', '3dhp'],
        sourcesRecorded: true,
        rankWords: "Second: the gazetteer's name, as NHD publishes it",
        shown: true,
        suggested: false,
        // No mention counts loaded (B01-7c, D325).
        emails: null,
        namesakes: { count: 1, capped: false },
      },
      {
        value: 'Auburn Water',
        sources: ['user'],
        sourcesRecorded: false,
        rankWords: "Above every catalog: a moderator's choice",
        shown: false,
        suggested: false,
        // No mention counts loaded (B01-7c, D325).
        emails: null,
        namesakes: { count: 0, capped: false },
      },
      {
        value: 'Lake Auburn',
        sources: ['osm'],
        sourcesRecorded: false,
        rankWords: "Last: a mapper's free text",
        shown: false,
        suggested: false,
        // No mention counts loaded (B01-7c, D325).
        emails: null,
        namesakes: { count: NAMESAKES_CAP, capped: true },
      },
    ]);
  });

  test('the Classes item: the ladder, the catalogs and depth, recorded and not', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const cls = {
      reviewReasons: ['class-conflict' as const],
      reviewReason: 'class-conflict' as const,
    };
    const recorded = await lake(t, {
      ...cls,
      name: '',
      surfaceAreaSqM: ac(7),
      maxDepthM: 4,
      maxDepthSource: 'state_agency',
      classClaims: [
        { source: 'nhd', value: 'wetland', token: 'nhd:fcode=46600', areaSqM: ac(7) },
        { source: 'osm', value: 'lakePond', token: 'osm:water=pond' },
        { source: '3dhp', value: 'lakePond' },
      ],
    });
    const old = await lake(t, { ...cls, meanDepthM: 2, meanDepthSource: 'lagos_us' });
    const bare = await lake(t, { ...cls, type: 'unclassified' });
    const read = async (id: Id<'waterBodies'>) => {
      const { item } = await mod.as.query(api.corpusTasks.item, {
        ref: `body:${id}`,
        lane: 'classConflicts',
      });
      if (item?.lane !== 'classConflicts') throw new Error('expected the Classes item');
      return item;
    };

    const a = await read(recorded);
    expect(a.facet).toBe('wetlandOrLake');
    expect(
      a.ladder.map((r) => [r.cls, r.now, r.suggested, r.byCatalog, r.consequence.kind]),
    ).toEqual([
      ['lakePond', true, false, { osm: 'osm:water=pond' }, 'stays'],
      ['wetland', false, false, { nhd: 'nhd:fcode=46600' }, 'leaves'],
      ['reservoir', false, false, {}, 'stays'],
      ['river', false, false, {}, 'stays'],
      ['bay', false, false, {}, 'waitsForParent'],
    ]);
    expect(a.ladder[1]?.consequence.words).toBe(
      'Refused by the size rules next campaign, as unnamed wetland under 50 ac',
    );
    // The lead words, their own field: the inspector brightens a refusal's alone.
    expect(a.ladder.map((r) => r.consequence.lead)).toEqual([
      'Stays',
      'Refused by the size rules',
      'Stays',
      'Stays',
      'Waits for a parent',
    ]);
    expect(a.claims).toEqual([
      { source: 'nhd', cls: 'wetland', token: 'nhd:fcode=46600', acres: 7 },
      { source: 'osm', cls: 'lakePond', token: 'osm:water=pond', acres: null },
      { source: '3dhp', cls: 'lakePond', token: null, acres: null },
    ]);
    expect(a.depth).toEqual({ meters: 4, source: 'state_agency', measure: 'max' });

    // Imported before its claims: the ladder still draws, the catalogs read not recorded.
    const b = await read(old);
    expect(b.facet).toBe('notRecorded');
    expect(b.claims).toBeNull();
    expect(b.ladder).toHaveLength(5);
    expect(b.ladder.every((r) => Object.keys(r.byCatalog).length === 0)).toBe(true);
    expect(b.depth).toEqual({ meters: 2, source: 'lagos_us', measure: 'mean' });

    // An unclassified body draws its own rung; no depth on file is null.
    const c = await read(bare);
    expect(c.ladder.map((r) => r.cls)).toEqual([
      'lakePond',
      'wetland',
      'reservoir',
      'river',
      'bay',
      'unclassified',
    ]);
    expect(c.ladder.at(-1)?.now).toBe(true);
    expect(c.depth).toBeNull();
  });

  test('raisedBy from the campaign run; raisedAgain after an evidence change; attached; neighbors', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const id = await lake(t, { lastCampaignId: 'n7-4-20261012' });
    const bare = await lake(t, { name: 'Bare Pond', lastCampaignId: 'no-run-row' });
    const read = async (ref: string) =>
      taskLaneItemOf((await mod.as.query(api.corpusTasks.item, { ref })).item);

    // No run on file, no geometry facts, nothing attached.
    const none = await read(`body:${bare}`);
    expect(none?.raisedBy).toBeNull();
    expect(none?.raisedAgain).toBeNull();
    expect(none?.neighbors).toBeNull();
    expect(none?.attached).toEqual({ reports: 0, landmarks: 0, asks: 0, capped: false });

    await t.run(async (ctx) => {
      // The campaign's merge and load, then by-hand passes that carry its id after them: the floor
      // prune, and a retirement from before it had its own kind. The campaign's day is its load's.
      for (const [kind, label, startedAt] of [
        ['corpus_merge', 'corpus merge', NOW - 2000],
        ['canonical_water', 'canonical water', NOW - 1000],
        ['floor_prune', 'prune below the area floor', NOW - 500],
        ['canonical_water', 'retire absorbed duplicates', NOW - 400],
      ] as const) {
        await ctx.db.insert('importRuns', {
          kind,
          label,
          campaignId: 'n7-4-20261012',
          deployment: 'test',
          isProd: false,
          status: 'succeeded',
          startedAt,
          counts: [],
          stages: [],
          failures: [],
          failuresTotal: 0,
        });
      }
      const author = await ctx.db.query('profiles').first();
      for (let i = 0; i <= ATTACHED_CAP; i++) {
        await ctx.db.insert('reports', {
          authorId: author?._id as Id<'profiles'>,
          waterBodyId: id,
          point: { lat: 44.005, lng: -71.995 },
          skateEndTime: NOW - i,
          reportTime: NOW - i,
          source: 'native',
          iceTypes: [],
          surfaceTags: [],
          photoIds: [],
          moderationStatus: 'visible',
          hazardIdsCreated: [],
          createdAt: NOW - i,
          updatedAt: NOW - i,
        } as never);
      }
      for (const removedAt of [undefined, NOW]) {
        await ctx.db.insert('bodyLandmarks', {
          waterBodyId: id,
          name: 'The Narrows',
          kind: 'point',
          point: { lat: 44.005, lng: -71.995 },
          source: 'moderator',
          externalIds: [],
          aliases: [],
          createdAt: NOW,
          updatedAt: NOW,
          ...(removedAt ? { removedAt } : {}),
        });
      }
      const ring = [
        [-72, 44],
        [-72, 44.01],
        [-72, 44],
      ];
      await ctx.db.insert('bodyGeoFacts', {
        waterBodyId: id,
        computedAt: NOW,
        neighbors: ['Taylor Pond', 'Gulf Island Pond', 'Lake Auburn', 'Fourth Pond'].map(
          (name) => ({
            waterBodyId: bare,
            name,
            ring,
          }),
        ),
      });
    });

    // Settled, then asked again by a campaign whose evidence changed: a new open task.
    const first = await decide(t, id, mod.id, NOW + 10);
    await t.run(async (ctx) => {
      await ctx.db.patch(id, {
        reviewReasons: ['name-conflict'],
        reviewReason: 'name-conflict',
        nameClaims: [...NAME_CLAIMS, { source: 'gnis', value: 'Basin Pond' }],
      });
      await syncBodyTasks(ctx, id, { now: NOW + 20 });
    });
    const again = await read(`body:${id}`);
    expect(again?.taskId).not.toBe(first.taskId);
    expect(again?.decided).toBeNull();
    expect(again?.raisedAgain).toEqual({
      previous: {
        at: NOW + 10,
        by: { userId: mod.id, displayName: 'Casey Example' },
        decision: 'kept',
        actionId: first.actionId,
        byMe: true,
      },
    });
    // The decided one is itself no raising again.
    expect((await read(first.taskId))?.raisedAgain).toBeNull();
    expect(again?.raisedBy).toEqual({ campaignId: 'n7-4-20261012', at: NOW - 1000 });
    expect(again?.attached).toEqual({ reports: ATTACHED_CAP, landmarks: 1, asks: 0, capped: true });
    expect(again?.neighbors?.map((n) => n.name)).toEqual([
      'Taylor Pond',
      'Gulf Island Pond',
      'Lake Auburn',
    ]);
    // No interior point on file for the body: no offset, never one guessed from its centroid.
    expect(again?.neighbors?.map((n) => n.offset)).toEqual([null, null, null]);
  });

  test("a neighbor's offset: point to point from the body's interior point, null for what isn't on file", async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    // The body's interior point, and a centroid on its shore the offset must not use.
    const middle = { lat: 44.005, lng: -71.995 };
    const id = await lake(t, { interiorPoint: middle, centroid: { lat: 44, lng: -72 } });
    const other = await lake(t, { name: 'Osmore Pond', displayScore: 0.1 });
    const bare = await lake(t, { name: 'Bare Pond', displayScore: 0.05 });
    // A narrow ring (a strip 16 m wide) whose inside point is due north of the body's, about a mile
    // and a tenth off.
    const north = 44.005 + 0.0159;
    const strip = (lat: number) => [
      [-71.9951, lat - 0.001],
      [-71.9949, lat - 0.001],
      [-71.9949, lat + 0.001],
      [-71.9951, lat + 0.001],
      [-71.9951, lat - 0.001],
    ];
    await t.run(async (ctx) => {
      for (const [waterBodyId, neighbors] of [
        [
          id,
          [
            { waterBodyId: other, name: 'Osmore Pond', ring: strip(north) },
            // A ring with no inside: no offset for it alone.
            {
              waterBodyId: bare,
              name: 'Bare Pond',
              ring: [
                [-72, 44],
                [-72, 44.01],
                [-72, 44],
              ],
            },
          ],
        ],
        // The bare body has no interior point: none of its neighbors gets an offset.
        [bare, [{ waterBodyId: id, name: 'The Basin', ring: strip(44.005) }]],
      ] as const) {
        await ctx.db.insert('bodyGeoFacts', {
          waterBodyId,
          computedAt: NOW,
          neighbors: neighbors.map((n) => ({ ...n, ring: n.ring.map((p) => [...p]) })),
        });
      }
    });
    const read = async (ref: string) =>
      taskLaneItemOf((await mod.as.query(api.corpusTasks.item, { ref })).item);

    const [osmore, noInside] = (await read(`body:${id}`))?.neighbors ?? [];
    expect(osmore?.name).toBe('Osmore Pond');
    expect(osmore?.offset?.meters).toBeCloseTo(0.0159 * 111_195, -1);
    expect(osmore?.offset?.meters).toBeGreaterThan(1.05 * 1609.344);
    expect(osmore?.offset?.meters).toBeLessThan(1.15 * 1609.344);
    // Due north: within a hair of 0, either side of it.
    const deg = osmore?.offset?.bearingDeg as number;
    expect(Math.min(deg, 360 - deg)).toBeLessThan(1);
    expect(noInside).toEqual({ id: bare, name: 'Bare Pond', offset: null });
    expect((await read(`body:${bare}`))?.neighbors).toEqual([
      { id, name: 'The Basin', offset: null },
    ]);
  });

  test('the nearest stored neighbor is served, first, wherever the search stored it; the rest keep the stored order', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const middle = { lat: 44.005, lng: -71.995 };
    const near = await lake(t, { interiorPoint: middle });
    const flat = await lake(t, { name: 'Flat Pond' });
    const many = await lake(t, { name: 'Many Pond', interiorPoint: middle });
    const tied = await lake(t, { name: 'Tied Pond', interiorPoint: middle });
    const empty = await lake(t, { name: 'Empty Pond', interiorPoint: middle });
    // A strip whose inside point lies `km` due north of the body's.
    const strip = (km: number) => {
      const lat = middle.lat + km / 111.195;
      return [
        [-71.9951, lat - 0.0001],
        [-71.9949, lat - 0.0001],
        [-71.9949, lat + 0.0001],
        [-71.9951, lat + 0.0001],
        [-71.9951, lat - 0.0001],
      ];
    };
    const noInside = [
      [-72, 44],
      [-72, 44.01],
      [-72, 44],
    ];
    // Five, in prominence order: the closest is the fourth, and one has no inside point.
    const five = [
      { name: 'Taylor Pond', ring: strip(3) },
      { name: 'Gulf Island Pond', ring: strip(2.5) },
      { name: 'Lake Auburn', ring: noInside },
      { name: 'Fourth Pond', ring: strip(0.5) },
      { name: 'Fifth Pond', ring: strip(1) },
    ];
    // One more than a search ever stores (its tested count, over the geo index): the one past the
    // last is no candidate, however near; every one before it is, however far down the list.
    const tooMany = Array.from({ length: NEIGHBOR_TESTED + 1 }, (_, i) => ({
      name: `Pond ${i + 1}`,
      ring: strip(i === NEIGHBOR_TESTED ? 0.1 : 5 - i * 0.1),
    }));
    await t.run(async (ctx) => {
      for (const [waterBodyId, neighbors] of [
        [near, five],
        // No interior point for the body: no offsets, so prominence order alone.
        [flat, five],
        [many, tooMany],
        // A tie: the earlier in prominence is the nearer.
        [
          tied,
          [
            { name: 'Taylor Pond', ring: strip(3) },
            { name: 'Twin A', ring: strip(1) },
            { name: 'Twin B', ring: strip(1) },
          ],
        ],
        [empty, []],
      ] as const) {
        await ctx.db.insert('bodyGeoFacts', {
          waterBodyId,
          computedAt: NOW,
          neighbors: neighbors.map((n) => ({
            waterBodyId: near,
            name: n.name,
            ring: n.ring.map((p) => [...p]),
          })),
        });
      }
    });
    const read = async (id: Id<'waterBodies'>) =>
      taskLaneItemOf((await mod.as.query(api.corpusTasks.item, { ref: `body:${id}` })).item)
        ?.neighbors;

    const served = await read(near);
    expect(served?.map((n) => n.name)).toEqual(['Fourth Pond', 'Taylor Pond', 'Gulf Island Pond']);
    expect(served?.[0]?.offset?.meters).toBeCloseTo(500, -1);
    expect(served?.[1]?.offset?.meters).toBeCloseTo(3000, -1);

    const prominence = await read(flat);
    expect(prominence?.map((n) => n.name)).toEqual([
      'Taylor Pond',
      'Gulf Island Pond',
      'Lake Auburn',
    ]);
    expect(prominence?.map((n) => n.offset)).toEqual([null, null, null]);

    // Pond 32 (1.9 km) is the nearest of the thirty-two; Pond 33 (0.1 km) is past the bound.
    expect((await read(many))?.map((n) => n.name)).toEqual([
      `Pond ${NEIGHBOR_TESTED}`,
      'Pond 1',
      'Pond 2',
    ]);
    expect((await read(tied))?.map((n) => n.name)).toEqual(['Twin A', 'Taylor Pond', 'Twin B']);
    expect(await read(empty)).toEqual([]);
    // Facts not computed yet: still `null`, never "none".
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('bodyGeoFacts')
        .withIndex('by_body', (q) => q.eq('waterBodyId', near))
        .unique();
      if (row !== null) await ctx.db.patch(row._id, { neighbors: undefined });
    });
    expect(await read(near)).toBeNull();
  });
});

// ── Contested as water is not 7a's (D307) ──────────────────────────────────────────────────────────────────────────

test('a class-dissent reason or stored classRefusals changes nothing these reads return', async () => {
  const t = harness();
  const mod = await person(t, 'Casey Example');
  const cls = {
    reviewReasons: ['class-conflict' as const],
    reviewReason: 'class-conflict' as const,
  };
  const conflict = await lake(t, {
    ...cls,
    classClaims: [
      { source: 'nhd', value: 'wetland' },
      { source: 'osm', value: 'lakePond' },
    ],
  });
  const names = await lake(t, { name: 'Lake Auburn', displayScore: 0.2 });
  const before = await everything(mod.as, [conflict, names]);

  await t.run(async (ctx) => {
    const refusals = [{ source: 'osm' as const, token: 'osm:natural=water', areaSqM: ac(7) }];
    await ctx.db.patch(conflict, {
      reviewReasons: ['class-dissent', 'class-conflict'],
      reviewReason: 'class-dissent',
      classRefusals: refusals,
    });
    await syncBodyTasks(ctx, conflict, { now: NOW + 1 });
    await ctx.db.patch(names, { classRefusals: refusals });
  });
  // A body with a dissent alone: no task, no count, no item.
  const dissent = await lake(t, {
    name: 'Dissent Pond',
    reviewReasons: ['class-dissent'],
    reviewReason: 'class-dissent',
  });
  expect(await tasksOf(t, dissent)).toEqual([]);

  expect(await everything(mod.as, [conflict, names])).toEqual(before);
  for (const lane of ['nameConflicts', 'classConflicts'] as const) {
    expect(
      (await mod.as.query(api.corpusTasks.item, { ref: `body:${dissent}`, lane })).item,
    ).toBeNull();
  }
});

// ── can, against the real rule ─────────────────────────────────────────────────────────────────────────

describe('can on every row and item equals corpusCan', () => {
  test('for a moderator, an admin and one leaving, on an open task, a decided one, and a body merged away or removed', async () => {
    const t = harness();
    const mod = await person(t, 'Casey Example');
    const admin = await person(t, 'Avery Example', 'admin');
    // Still reads the lanes, but every write would refuse: the rule must be asked as this viewer.
    const leaving = await person(t, 'Jordan Example');
    await t.run((ctx) => ctx.db.patch(leaving.id, { deletionRequestedAt: NOW }));
    const survivor = await lake(t, {
      name: 'Lake Auburn',
      reviewReasons: undefined,
      reviewReason: undefined,
    });
    const open = await lake(t, { name: 'Open Pond' });
    const decided = await lake(t, { name: 'Decided Pond' });
    const merged = await lake(t, { name: 'Merged Pond' });
    const removed = await lake(t, { name: 'Removed Pond' });
    const cls = await lake(t, {
      name: 'Class Pond',
      reviewReasons: ['class-conflict'],
      reviewReason: 'class-conflict',
    });
    await decide(t, decided, admin.id, NOW + 1);
    await t.run(async (ctx) => {
      await ctx.db.patch(merged, { mergedIntoId: survivor, dedupStatus: 'merged' });
      await ctx.db.patch(removed, { removedAt: NOW + 2 });
    });
    const expected = (viewerId: Id<'profiles'>, task: Doc<'corpusTasks'>) =>
      t.run(async (ctx) => {
        const viewer = (await ctx.db.get(viewerId)) as Doc<'profiles'>;
        return rules.corpusCan(ctx, viewer, task, await ctx.db.get(task.waterBodyId));
      });
    for (const who of [mod, admin, leaving]) {
      for (const id of [open, decided, merged, removed, cls]) {
        const task = (await tasksOf(t, id))[0] as Doc<'corpusTasks'>;
        const { item } = await who.as.query(api.corpusTasks.item, { ref: task._id });
        expect(item?.can).toEqual(await expected(who.id, task));
      }
      for (const lane of ['nameConflicts', 'classConflicts'] as const) {
        for (const tab of [undefined, 'decided']) {
          const page = await who.as.query(api.corpusTasks.listPage, {
            lane,
            ...(tab ? { tab } : {}),
          });
          for (const row of page.rows.map(taskRowOf)) {
            const task = (await t.run((ctx) => ctx.db.get(row.taskId))) as Doc<'corpusTasks'>;
            expect(row.can).toEqual(await expected(who.id, task));
          }
        }
      }
    }
    // Not a match on nulls alone: the rule's distinct answers all reach the reads.
    const can = async (id: Id<'waterBodies'>) =>
      (await admin.as.query(api.corpusTasks.item, { ref: `body:${id}` })).item?.can;
    expect(await can(open)).toEqual({ pickName: null, keepName: null });
    expect(await can(cls)).toEqual({ setClass: null, keepClass: null });
    expect((await can(decided))?.pickName).toMatch(/^Decided by Avery Example/);
    expect(await can(merged)).toEqual({ pickName: TASK_LEFT.merged, keepName: TASK_LEFT.merged });
    expect(await can(removed)).toEqual({
      pickName: TASK_LEFT.removed,
      keepName: TASK_LEFT.removed,
    });
    const leavingCan = (await leaving.as.query(api.corpusTasks.item, { ref: `body:${open}` })).item
      ?.can;
    expect(leavingCan).toEqual({
      pickName: DELETION_PENDING_MESSAGE,
      keepName: DELETION_PENDING_MESSAGE,
    });
  });
});
