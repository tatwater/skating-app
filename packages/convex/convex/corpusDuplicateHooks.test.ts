/**
 * **The Duplicates lane's hooks** (B01-7b, GR3, GR4): every path that flags a pair writes why
 * (`dedupEvidence`) beside the candidates and calls the one writer — the import's `merge` and
 * `conflict` verdicts (`catalog-id`), the reconciliation (`reconciliation`), and the import's partner
 * stamping from the merge's `duplicateOf` (`import-overlap`), which resolves a pair from whichever
 * half loads second and holds a pair both halves settled (D306) — and the one-time partner backfill
 * (`corpusTaskJobs:stampPartners`), dry by default, paged and idempotent.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { countKeysOf } from './lib/corpusTasks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

const square = (x: number): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, 0],
      [x + 1, 0],
      [x + 1, 1],
      [x, 1],
      [x, 0],
    ],
  ],
});

type Partner = { osmId?: string; nhdId?: string; threeDhpId?: string };
type Rec = {
  externalId: string;
  x?: number;
  osmId?: string;
  nhdId?: string;
  reviewReasons?: Doc<'waterBodies'>['reviewReasons'];
  duplicateOf?: Partner[];
};

function record(r: Rec) {
  const x = r.x ?? 0;
  return {
    source: 'osm' as const,
    states: ['VT'],
    externalId: r.externalId,
    osmId: r.osmId ?? r.externalId,
    ...(r.nhdId !== undefined ? { nhdId: r.nhdId } : {}),
    name: 'Example Pond',
    type: 'lakePond' as const,
    polygon: square(x),
    bbox: { minLat: 0, minLng: x, maxLat: 1, maxLng: x + 1 },
    centroid: { lat: 0.5, lng: x + 0.5 },
    surfaceAreaSqM: 1_000_000,
    ...(r.reviewReasons !== undefined ? { reviewReasons: r.reviewReasons } : {}),
    ...(r.duplicateOf !== undefined ? { duplicateOf: r.duplicateOf } : {}),
  };
}

const load = (t: T, recs: Rec[]) =>
  t.mutation(internal.waterBodies.importCanonical, { bodies: recs.map(record) });

async function bodyOf(t: T, osmId: string): Promise<Doc<'waterBodies'>> {
  const body = await t.run((ctx) =>
    ctx.db
      .query('waterBodies')
      .withIndex('by_osm_id', (q) => q.eq('osmId', osmId))
      .first(),
  );
  if (body === null) throw new Error(`no body ${osmId}`);
  return body;
}

const tasks = (t: T) => t.run((ctx) => ctx.db.query('corpusTasks').collect());
const openPairs = async (t: T) =>
  (await tasks(t)).filter((x) => x.kind === 'pair' && x.status === 'open');

async function expectCountsTally(t: T) {
  const all = await tasks(t);
  const counts = await t.run((ctx) => ctx.db.query('corpusTaskCounts').collect());
  const tally = new Map<string, number>();
  for (const task of all) {
    for (const key of countKeysOf(task)) tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  const stored = new Map<string, number>();
  for (const row of counts) stored.set(row.key, (stored.get(row.key) ?? 0) + row.count);
  for (const key of new Set([...tally.keys(), ...stored.keys()])) {
    expect(stored.get(key) ?? 0, key).toBe(tally.get(key) ?? 0);
  }
}

async function moderator(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'user_mod',
      displayName: 'Mod Test-Person',
      username: 'mod',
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
      role: 'moderator',
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject: 'user_mod' });
}

describe('the import’s catalog-id verdicts write their evidence', () => {
  test('a merge verdict flags both rows near-certain for a shared catalog id, and files the pair', async () => {
    const t = harness();
    await load(t, [{ externalId: 'way/1' }, { externalId: 'way/2', x: 3, nhdId: 'N1' }]);
    // One record whose OSM id is the first row's and whose NHD id is the second's: two rows.
    expect(await load(t, [{ externalId: 'way/1', nhdId: 'N1' }])).toMatchObject({
      queuedForMerge: 1,
    });
    const a = await bodyOf(t, 'way/1');
    const b = await bodyOf(t, 'way/2');
    expect(a).toMatchObject({ dedupStatus: 'near_certain', duplicateCandidateIds: [b._id] });
    expect(a.dedupEvidence).toEqual([{ otherId: b._id, reason: 'catalog-id' }]);
    expect((await openPairs(t)).map((x) => [x.key, x.facet])).toEqual([
      [pairKeyOf(a._id, b._id), 'nearCertain'],
    ]);
    await expectCountsTally(t);
  });

  test('a conflict verdict flags the rows one id splits across', async () => {
    const t = harness();
    await load(t, [{ externalId: 'way/1' }, { externalId: 'way/2', x: 3 }]);
    // Two stored rows on one OSM id: the corpus breaking its own uniqueness.
    await t.run(async (ctx) => {
      const two = await ctx.db
        .query('waterBodies')
        .withIndex('by_osm_id', (q) => q.eq('osmId', 'way/2'))
        .first();
      if (two) await ctx.db.patch(two._id, { osmId: 'way/1' });
    });
    expect(await load(t, [{ externalId: 'way/1' }])).toMatchObject({ conflicts: 1 });
    const pairs = await openPairs(t);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.facet).toBe('nearCertain');
    await expectCountsTally(t);
  });
});

describe('the reconciliation writes its evidence', () => {
  test('a group is flagged near-certain for the reconciliation, a merged body skipped', async () => {
    const t = harness();
    await load(t, [
      { externalId: 'way/1' },
      { externalId: 'way/2', x: 3 },
      { externalId: 'way/3', x: 6 },
    ]);
    const [a, b, c] = [
      await bodyOf(t, 'way/1'),
      await bodyOf(t, 'way/2'),
      await bodyOf(t, 'way/3'),
    ];
    await t.run((ctx) => ctx.db.patch(c._id, { dedupStatus: 'merged', mergedIntoId: a._id }));
    const res = await t.mutation(internal.waterBodies.importReconciliation, {
      duplicateGroups: [[a._id, b._id, c._id]],
    });
    expect(res).toMatchObject({ flagged: 2, flagSkipped: 1 });
    const A = await bodyOf(t, 'way/1');
    // Only live bodies are named: the merged member is not listed by its group.
    expect(A.duplicateCandidateIds).toEqual([b._id]);
    expect(A.dedupEvidence).toEqual([{ otherId: b._id, reason: 'reconciliation' }]);
    // The merged member names no live pair: only a–b is filed.
    expect((await openPairs(t)).map((x) => x.key)).toEqual([pairKeyOf(a._id, b._id)]);
    await expectCountsTally(t);
  });
});

describe('the import’s partner stamping (GR3)', () => {
  const A: Rec = {
    externalId: 'way/10',
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: [{ nhdId: 'N20' }],
  };
  const B: Rec = {
    externalId: 'way/20',
    nhdId: 'N20',
    x: 3,
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: [{ osmId: 'way/10' }],
  };

  test('a partner loaded later resolves the pair from its own side; both store their partners', async () => {
    const t = harness();
    expect((await load(t, [A])).partners).toEqual({
      flagged: 0,
      alreadyFlagged: 0,
      held: 0,
      unresolved: 1,
    });
    // Alone, the duplicate question is a solo task.
    expect((await tasks(t)).map((x) => x.kind)).toEqual(['reason']);
    expect((await load(t, [B])).partners).toMatchObject({ flagged: 1 });
    const [a, b] = [await bodyOf(t, 'way/10'), await bodyOf(t, 'way/20')];
    expect(a.duplicateOf).toEqual([{ nhdId: 'N20' }]);
    expect(b.duplicateOf).toEqual([{ osmId: 'way/10' }]);
    for (const [self, other] of [
      [a, b],
      [b, a],
    ] as const) {
      expect(self).toMatchObject({ dedupStatus: 'suspected_duplicate' });
      expect(self.duplicateCandidateIds).toEqual([other._id]);
      expect(self.dedupEvidence).toEqual([{ otherId: other._id, reason: 'import-overlap' }]);
    }
    const open = (await tasks(t)).filter((x) => x.status === 'open');
    expect(open.map((x) => [x.kind, x.facet])).toEqual([['pair', 'suspected']]);
    // The campaign again: the same pair, nothing written twice.
    expect((await load(t, [A, B])).partners).toMatchObject({ flagged: 0, alreadyFlagged: 2 });
    await expectCountsTally(t);
  });

  test('a pair both halves settled is held by the next campaign; changed partners ask again', async () => {
    const t = harness();
    const mod = await moderator(t);
    await load(t, [A, B]);
    const [pair] = await openPairs(t);
    await mod.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (pair as Doc<'corpusTasks'>)._id,
        verb: 'notDuplicates',
      }),
    );
    // The campaign re-sends both: held, no flag, no task.
    expect((await load(t, [A, B])).partners).toMatchObject({ held: 2, flagged: 0 });
    expect(await openPairs(t)).toEqual([]);
    expect((await bodyOf(t, 'way/10')).duplicateCandidateIds).toBeUndefined();
    // A partner gaining a catalog id is new evidence: the pair is asked again.
    const changed = { ...A, duplicateOf: [{ nhdId: 'N20', threeDhpId: 'X' }] };
    expect((await load(t, [changed, B])).partners.flagged).toBeGreaterThan(0);
    expect(await openPairs(t)).toHaveLength(1);
    await expectCountsTally(t);
  });

  test('`[]` clears no flag; an older loader’s record keeps the stored partners', async () => {
    const t = harness();
    await load(t, [A, B]);
    await load(t, [{ ...A, duplicateOf: [] }]);
    const a = await bodyOf(t, 'way/10');
    expect(a.duplicateOf).toEqual([]);
    expect(a.duplicateCandidateIds?.length).toBe(1);
    expect(await openPairs(t)).toHaveLength(1);
    const { duplicateOf: _absent, ...older } = B;
    await load(t, [older]);
    expect((await bodyOf(t, 'way/20')).duplicateOf).toEqual([{ osmId: 'way/10' }]);
    await expectCountsTally(t);
  });

  test('a record with two partners, sent again, writes nothing: its evidence keeps its order', async () => {
    const t = harness();
    const hub: Rec = {
      externalId: 'way/30',
      duplicateOf: [{ osmId: 'way/31' }, { osmId: 'way/32' }],
    };
    await load(t, [{ externalId: 'way/31', x: 3 }, { externalId: 'way/32', x: 6 }, hub]);
    const before = await bodyOf(t, 'way/30');
    expect(before.dedupEvidence).toHaveLength(2);
    // Each partner is stamped alone: a stamp must not move the other's entry, or the same flags
    // would read as changed every campaign.
    expect((await load(t, [hub])).partners).toMatchObject({ flagged: 0, alreadyFlagged: 2 });
    expect((await bodyOf(t, 'way/30')).dedupEvidence).toEqual(before.dedupEvidence);
    expect(await openPairs(t)).toHaveLength(2);
    await expectCountsTally(t);
  });
});

describe('the partner backfill (stampPartners)', () => {
  const half = (name: string, ids: { source: 'osm' | 'nhd' | '3dhp'; id: string }[]) => ({
    name,
    ids,
  });

  async function stored(t: T) {
    await load(t, [
      { externalId: 'way/1', reviewReasons: ['duplicate-candidate'] },
      { externalId: 'way/2', x: 3, nhdId: 'N2', reviewReasons: ['duplicate-candidate'] },
      { externalId: 'way/3', x: 6 },
      { externalId: 'way/4', x: 9 },
    ]);
  }

  const PAIRS = [
    {
      a: half('Example Pond', [{ source: 'osm', id: 'way/1' }]),
      // The group's other catalogs first: the half resolves on whichever id the import stored.
      b: half('Example Pond', [
        { source: '3dhp', id: 'NOPE' },
        { source: 'nhd', id: 'N2' },
      ]),
      iou: 0.62,
    },
    {
      a: half('Third Pond', [{ source: 'osm', id: 'way/3' }]),
      b: half('Fourth Pond', [{ source: 'osm', id: 'way/4' }]),
    },
    {
      a: half('Ghost Pond', [{ source: 'osm', id: 'way/99' }]),
      b: half('Third Pond', [{ source: 'osm', id: 'way/3' }]),
    },
  ];

  test('dry by default: reads every pair, writes nothing, names what doesn’t resolve', async () => {
    const t = harness();
    await stored(t);
    const before = await t.run((ctx) => ctx.db.query('waterBodies').collect());
    const answer = await t.mutation(internal.corpusTaskJobs.stampPartners, { pairs: PAIRS });
    expect(answer).toMatchObject({
      dryRun: true,
      considered: 3,
      written: 2,
      alreadyFlagged: 0,
      held: 0,
      unresolvedCount: 1,
      next: null,
    });
    expect(answer.unresolved).toEqual([{ name: 'Ghost Pond', key: 'osm:way/99' }]);
    expect(await t.run((ctx) => ctx.db.query('waterBodies').collect())).toEqual(before);
    expect(await openPairs(t)).toEqual([]);
  });

  test('applied: a page at a time, scheduling itself; the partners, flags and IoU written; idempotent', async () => {
    const t = harness();
    await stored(t);
    vi.useFakeTimers();
    const first = await t.mutation(internal.corpusTaskJobs.stampPartners, {
      pairs: PAIRS,
      apply: true,
      pageSize: 1,
    });
    expect(first).toMatchObject({ considered: 1, written: 1, next: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [a, b] = [await bodyOf(t, 'way/1'), await bodyOf(t, 'way/2')];
    expect(a.duplicateOf).toEqual([{ osmId: 'way/2', nhdId: 'N2' }]);
    expect(b.duplicateOf).toEqual([{ osmId: 'way/1' }]);
    expect(a.dedupEvidence).toEqual([{ otherId: b._id, reason: 'import-overlap', iou: 0.62 }]);
    const pairs = await openPairs(t);
    expect(pairs).toHaveLength(2);
    // The solos left: their bodies' questions are held by the pair now.
    expect((await tasks(t)).filter((x) => x.kind === 'reason' && x.status === 'open')).toEqual([]);
    const run = await t.run((ctx) =>
      ctx.db
        .query('corpusTaskJobRuns')
        .withIndex('by_job', (q) => q.eq('job', 'stampPartners'))
        .first(),
    );
    expect(run).toMatchObject({ done: true, cursor: null });
    // Again: nothing new.
    const again = await t.mutation(internal.corpusTaskJobs.stampPartners, {
      pairs: PAIRS,
      apply: true,
    });
    expect(again).toMatchObject({ written: 0, alreadyFlagged: 2, unresolvedCount: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await openPairs(t)).toHaveLength(2);
    await expectCountsTally(t);
    // And dry, after: already flagged.
    expect(await t.mutation(internal.corpusTaskJobs.stampPartners, { pairs: PAIRS })).toMatchObject(
      { written: 0, alreadyFlagged: 2 },
    );
  });

  test('a pair both halves settled is held, as the import holds it', async () => {
    const t = harness();
    const mod = await moderator(t);
    await stored(t);
    vi.useFakeTimers();
    await t.mutation(internal.corpusTaskJobs.stampPartners, {
      pairs: PAIRS.slice(0, 1),
      apply: true,
    });
    const [pair] = await openPairs(t);
    vi.useRealTimers();
    await mod.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (pair as Doc<'corpusTasks'>)._id,
        verb: 'notDuplicates',
      }),
    );
    expect(
      await t.mutation(internal.corpusTaskJobs.stampPartners, { pairs: PAIRS.slice(0, 1) }),
    ).toMatchObject({ held: 1, written: 0 });
    expect(
      await t.mutation(internal.corpusTaskJobs.stampPartners, {
        pairs: PAIRS.slice(0, 1),
        apply: true,
      }),
    ).toMatchObject({ held: 1, written: 0 });
    expect(await openPairs(t)).toEqual([]);
  });

  test('a half removed since is named unresolved, dry and applied alike — never counted written', async () => {
    const t = harness();
    await stored(t);
    const fourth = await bodyOf(t, 'way/4');
    await t.run((ctx) => patchBody(ctx, fourth._id, { removedAt: Date.now() }));
    const pairs = PAIRS.slice(1, 2);
    const expected = {
      considered: 1,
      written: 0,
      alreadyFlagged: 0,
      held: 0,
      unresolvedCount: 1,
      unresolved: [{ name: 'Fourth Pond', key: 'osm:way/4' }],
    };
    expect(await t.mutation(internal.corpusTaskJobs.stampPartners, { pairs })).toMatchObject(
      expected,
    );
    expect(
      await t.mutation(internal.corpusTaskJobs.stampPartners, { pairs, apply: true }),
    ).toMatchObject(expected);
    expect(await openPairs(t)).toEqual([]);
  });
});
