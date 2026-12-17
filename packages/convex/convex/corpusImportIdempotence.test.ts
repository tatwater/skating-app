/**
 * **An unchanged re-load changes nothing** (B01-7b, GR3, GR10, D306): the import's partner stamping
 * and the orphan bay's re-measure, run over a world holding every 7b shape — a pair from both sides,
 * a body with two partners, a *Catalog twice*, an orphan bay, partners resolving to nothing, to a
 * merged-away row and to the body itself — then the same records sent again: no task, no flag, no
 * evidence, no audit row and no count moves. Held decisions (*Not duplicates*, *Not a bay*) survive
 * the re-load, and are asked again only when their own evidence changes.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { countKeysOf } from './lib/corpusTasks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;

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

async function moderator(t: T) {
  await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: 'user_mod',
      displayName: 'Mod Test-Person',
      username: 'mod',
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role: 'moderator',
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return t.withIdentity({ subject: 'user_mod' });
}

/** A square `size` degrees on a side at (x, y). */
const square = (x: number, y = 0, size = 1): Polygon => ({
  type: 'Polygon',
  coordinates: [
    [
      [x, y],
      [x + size, y],
      [x + size, y + size],
      [x, y + size],
      [x, y],
    ],
  ],
});

type Partner = { osmId?: string; nhdId?: string; threeDhpId?: string };
type Rec = {
  externalId: string;
  x?: number;
  y?: number;
  size?: number;
  type?: Doc<'waterBodies'>['type'];
  name?: string;
  reviewReasons?: Doc<'waterBodies'>['reviewReasons'];
  duplicateOf?: Partner[];
  absorbedFeatures?: { source: 'osm' | 'nhd'; externalId: string; areaSqM: number }[];
  nhdId?: string;
  threeDhpId?: string;
};

function record(r: Rec) {
  const x = r.x ?? 0;
  const y = r.y ?? 0;
  const size = r.size ?? 1;
  return {
    source: 'osm' as const,
    states: ['VT'],
    externalId: r.externalId,
    osmId: r.externalId,
    name: r.name ?? 'Example Pond',
    type: r.type ?? ('lakePond' as const),
    polygon: square(x, y, size),
    bbox: { minLat: y, minLng: x, maxLat: y + size, maxLng: x + size },
    centroid: { lat: y + size / 2, lng: x + size / 2 },
    surfaceAreaSqM: Math.round(1_000_000 * size * size),
    ...(r.reviewReasons !== undefined ? { reviewReasons: r.reviewReasons } : {}),
    ...(r.duplicateOf !== undefined ? { duplicateOf: r.duplicateOf } : {}),
    ...(r.absorbedFeatures !== undefined ? { absorbedFeatures: r.absorbedFeatures } : {}),
    ...(r.nhdId !== undefined ? { nhdId: r.nhdId } : {}),
    ...(r.threeDhpId !== undefined ? { threeDhpId: r.threeDhpId } : {}),
  };
}

/** Load, then run every function the load scheduled (the bay's measure, the library's refresh). */
async function load(t: T, recs: Rec[]) {
  const out = await t.mutation(internal.waterBodies.importCanonical, { bodies: recs.map(record) });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return out;
}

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

/**
 * Every body field the corpus's questions read, by osm id — the import's own bookkeeping (when it
 * last saw the row, which campaign) is the one thing a re-load is allowed to move.
 */
const BOOKKEEPING = new Set(['_creationTime', 'lastImportedAt', 'lastCampaignId', 'updatedAt']);

async function census(t: T) {
  return t.run(async (ctx) => {
    const bodies = await ctx.db.query('waterBodies').collect();
    const tasks = await ctx.db.query('corpusTasks').collect();
    const counts = await ctx.db.query('corpusTaskCounts').collect();
    const actions = await ctx.db.query('moderationActions').collect();
    return {
      bodies: Object.fromEntries(
        bodies.map((b) => [
          b.osmId ?? b._id,
          Object.fromEntries(Object.entries(b).filter(([k]) => !BOOKKEEPING.has(k))),
        ]),
      ),
      tasks: tasks.map(({ _creationTime: _c, ...rest }) => rest),
      counts: Object.fromEntries(counts.map((c) => [c.key, c.count])),
      actions: actions.length,
    };
  });
}

async function expectCountsTally(t: T) {
  const { tasks, counts } = await t.run(async (ctx) => ({
    tasks: await ctx.db.query('corpusTasks').collect(),
    counts: await ctx.db.query('corpusTaskCounts').collect(),
  }));
  const tally = new Map<string, number>();
  for (const task of tasks) {
    for (const key of countKeysOf(task)) tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  const stored = new Map<string, number>();
  for (const row of counts) stored.set(row.key, (stored.get(row.key) ?? 0) + row.count);
  for (const key of new Set([...tally.keys(), ...stored.keys()])) {
    expect(stored.get(key) ?? 0, key).toBe(tally.get(key) ?? 0);
  }
}

const DUP: Doc<'waterBodies'>['reviewReasons'] = ['duplicate-candidate'];

/** The world: every shape the 7b lanes file, and every way a partner can fail to resolve. */
const WORLD: Rec[] = [
  // A pair named from both sides.
  { externalId: 'way/1', reviewReasons: DUP, duplicateOf: [{ osmId: 'way/2' }] },
  { externalId: 'way/2', x: 3, reviewReasons: DUP, duplicateOf: [{ osmId: 'way/1' }] },
  // One body with two partners, named one-sidedly.
  {
    externalId: 'way/30',
    x: 6,
    reviewReasons: DUP,
    duplicateOf: [{ osmId: 'way/31' }, { osmId: 'way/32' }],
  },
  { externalId: 'way/31', x: 9 },
  { externalId: 'way/32', x: 12 },
  // *Catalog twice*.
  {
    externalId: 'way/40',
    x: 15,
    reviewReasons: ['same-source-duplicate'],
    absorbedFeatures: [{ source: 'osm', externalId: 'way/41', areaSqM: 5_000 }],
  },
  // An orphan bay half inside a lake (the lake is larger, so it is a candidate parent).
  { externalId: 'way/49', x: 18, size: 2, name: 'Big Lake' },
  {
    externalId: 'way/50',
    x: 19.5,
    y: 0.5,
    size: 1,
    type: 'bay',
    name: 'Hebron Bay',
    reviewReasons: ['bay-without-parent'],
  },
  // Partners that resolve to nothing, to the body itself, and to a merged-away row.
  { externalId: 'way/60', x: 24, reviewReasons: DUP, duplicateOf: [{ nhdId: 'NOWHERE' }] },
  { externalId: 'way/61', x: 27, reviewReasons: DUP, duplicateOf: [{ osmId: 'way/61' }] },
  { externalId: 'way/62', x: 30, reviewReasons: DUP, duplicateOf: [{ osmId: 'way/63' }] },
];

/** Load the world with `way/63` merged away into `way/1` before its partner names it. */
async function world(t: T) {
  vi.useFakeTimers();
  await load(t, [{ externalId: 'way/63', x: 33 }]);
  const lake = await load(t, [{ externalId: 'way/1' }]);
  void lake;
  const [one, gone] = [await bodyOf(t, 'way/1'), await bodyOf(t, 'way/63')];
  await t.run((ctx) => ctx.db.patch(gone._id, { mergedIntoId: one._id, dedupStatus: 'merged' }));
  await load(t, WORLD);
  // A second pass: a partner that loaded after its lister in the first is found now from its side.
  await load(t, WORLD);
}

describe('an unchanged re-load (B01-7b)', () => {
  test('writes no task, no flag, no evidence, no count and no audit row', async () => {
    const t = harness();
    await world(t);
    const before = await census(t);
    // The world is what the test claims: three pairs open, the bay measured, the twice-cataloged
    // body and the unresolvable partners each a solo question.
    const open = before.tasks.filter((x) => x.status === 'open');
    expect(open.filter((x) => x.kind === 'pair')).toHaveLength(3);
    expect(open.filter((x) => x.lane === 'orphanBays').map((x) => x.facet)).toEqual([
      'partlyInside',
    ]);
    const self = await bodyOf(t, 'way/61');
    expect(self.duplicateCandidateIds ?? []).toEqual([]);
    const toMerged = await bodyOf(t, 'way/62');
    expect(toMerged.duplicateCandidateIds ?? []).toEqual([]);

    const again = await load(t, WORLD);
    expect(again.partners.flagged).toBe(0);
    expect(await census(t)).toEqual(before);
    await expectCountsTally(t);
  });

  test('the library’s refresh after it writes no name key (B01-7c): keys change only with names', async () => {
    const t = harness();
    await world(t);
    const drain = async () => {
      for (let i = 0; i < 10; i++) {
        const out = await t.mutation(internal.bodyLibrary.drainQueue, {});
        if (!out.more) return;
      }
    };
    await drain();
    const keys = () =>
      t.run(async (ctx) =>
        (await ctx.db.query('bodyNameKeys').collect()).map(({ _creationTime: _c, ...r }) => r),
      );
    const before = await keys();
    // Every listed body goes by its name in its state; the merged-away one by none.
    expect(before.length).toBeGreaterThan(0);
    const gone = await bodyOf(t, 'way/63');
    expect(before.some((k) => k.waterBodyId === gone._id)).toBe(false);
    await load(t, WORLD);
    await drain();
    expect(await keys()).toEqual(before);
    // A name that changes moves its keys, and only its.
    await load(t, [{ ...WORLD[3], name: 'Renamed Pond' } as Rec]);
    await drain();
    const after = await keys();
    const renamed = await bodyOf(t, 'way/31');
    expect(after.filter((k) => k.waterBodyId === renamed._id).map((k) => k.key)).toEqual([
      'renamed pond',
    ]);
    expect(after.filter((k) => k.waterBodyId !== renamed._id)).toEqual(
      before.filter((k) => k.waterBodyId !== renamed._id),
    );
  });

  test('a held Not duplicates and Not a bay survive it; changed evidence asks each again', async () => {
    const t = harness();
    const mod = await moderator(t);
    await world(t);
    const open = (await census(t)).tasks.filter((x) => x.status === 'open');
    const one = await bodyOf(t, 'way/1');
    const pair = open.find((x) => x.kind === 'pair' && x.waterBodyId === one._id);
    const bay = open.find((x) => x.lane === 'orphanBays');
    await mod.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (pair as { _id: Doc<'corpusTasks'>['_id'] })._id,
        verb: 'notDuplicates',
      }),
    );
    await mod.mutation(
      api.corpusBays.notABay,
      await drawnNow(t, {
        shown: 'bay',
        taskId: (bay as { _id: Doc<'corpusTasks'>['_id'] })._id,
        bodyClass: 'lakePond',
      }),
    );
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const held = await census(t);

    // The same campaign again: both held, nothing moves.
    const again = await load(t, WORLD);
    expect(again.partners.flagged).toBe(0);
    expect(await census(t)).toEqual(held);
    await expectCountsTally(t);

    // A partner gaining a catalog id is new evidence for the pair; a redrawn outline for the bay.
    const changed = WORLD.map((r) => {
      if (r.externalId === 'way/1') return { ...r, duplicateOf: [{ osmId: 'way/2', nhdId: 'N2' }] };
      if (r.externalId === 'way/50') return { ...r, x: 19.4 };
      return r;
    });
    await load(t, changed);
    const asked = (await census(t)).tasks.filter((x) => x.status === 'open');
    expect(asked.filter((x) => x.kind === 'pair' && x.waterBodyId === one._id)).toHaveLength(1);
    expect(asked.filter((x) => x.lane === 'orphanBays')).toHaveLength(1);
    await expectCountsTally(t);
  });

  test('with a tombstone its survivor’s line names: the first load moves the id, the second nothing', async () => {
    // D331: the survivor's own line carries an id only its merged-away half holds (Divol Pond's
    // shape), and a lister names the survivor through that id. Once the id has moved, a re-load is
    // a re-load.
    const t = harness();
    vi.useFakeTimers();
    await load(t, [
      { externalId: 'way/70', nhdId: 'N70' },
      { externalId: 'way/71', x: 0.1, threeDhpId: 'T71' },
    ]);
    const [survivor, folded] = [await bodyOf(t, 'way/70'), await bodyOf(t, 'way/71')];
    await t.run((ctx) =>
      ctx.db.patch(folded._id, { mergedIntoId: survivor._id, dedupStatus: 'merged' }),
    );
    const campaign: Rec[] = [
      { externalId: 'way/70', nhdId: 'N70', threeDhpId: 'T71' },
      {
        externalId: 'way/72',
        x: 3,
        reviewReasons: DUP,
        duplicateOf: [{ threeDhpId: 'T71' }],
      },
    ];
    const first = await load(t, campaign);
    expect(first).toMatchObject({ queuedForMerge: 0, followedMerges: 1 });
    expect(first.partners.flagged).toBe(1);
    expect((await bodyOf(t, 'way/72')).duplicateCandidateIds).toEqual([survivor._id]);
    const before = await census(t);
    const again = await load(t, campaign);
    expect(again).toMatchObject({ queuedForMerge: 0, followedMerges: 0 });
    expect(again.partners.flagged).toBe(0);
    expect(await census(t)).toEqual(before);
    await expectCountsTally(t);
  });
});
