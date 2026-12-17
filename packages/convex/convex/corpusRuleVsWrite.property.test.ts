/**
 * **One rule, two answers — proved by property** (B01-7b): for random worlds, what the reads offer
 * is what the writes do.
 *
 * - **Duplicates**: random pair, solo and *Catalog twice* states (the partner merged, removed or
 *   deleted; either side a skater's drawing pending, approved or rejected; an unmerge running on a
 *   side; moderator lists whose union passes the cap; the task decided), moderators and admins. For
 *   every verb, the item's `can` (`corpusTasks.item`) and the list row's (`corpusTasks.listPage`):
 *   a verb allowed is accepted by `decideDuplicate`, a verb refused is refused by it in the same
 *   sentence, and a verb not drawn is refused. The row may differ from the item in one documented
 *   place only: the merge's weight (`weighedPairCan`), which a row leaves to the write.
 * - **Orphan bays**: random worlds of one orphan bay and one to three bodies around it (inside it,
 *   holding more or less than the floor, touching within 30 m, 45 m off, far), lakes or bays,
 *   larger or smaller than it, removed or merged before or after the measure, the first maybe
 *   holding a bay of the orphan's name or over it. Every candidate `bayParents` answers, each verb
 *   (`makeBay`, `bayToLandmark`, and `foldIntoBay` where it names an existing bay): `null` ⇒ the
 *   write accepts it; a sentence ⇒ the write throws that sentence. And the row's `can` for the
 *   suggested parent (the best stored holder) against the write named that parent: the same
 *   sentence wherever the rung answers, with the rung's own two sentences (not measured, nothing
 *   holds it) and the checks only the whole rule makes (the merge's weight and refusals, the child's
 *   own rules) as the documented leeway.
 *
 * Every write runs in a fresh world built from the same spec, so no write sees another's.
 * `CORPUS_PROPERTY_RUNS` scales the runs (the report runs it at 20×).
 */

import {
  MAX_MODERATOR_ALIASES,
  polygonBBox,
  primaryReviewReason,
  REVIEW_REASONS,
  type ReviewReason,
  representativePoint,
  surfaceAreaSqM,
  type WaterBodyClass,
} from '@skating/core';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { Polygon } from 'geojson';
import { describe, expect, test } from 'vitest';
import { patchBody } from '../test/bodyFixtures';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { rebuildBodyLibrary } from './lib/bodyLibrary';
import { refreshBodyNames } from './lib/bodyNames';
import type { ShapeSource } from './lib/bodyShapes';
import { syncWaterBodyCells } from './lib/cellIndex';
import type { CorpusCan, CorpusVerb } from './lib/corpusRules';
import { BAY_NOT_MEASURED, NOTHING_HOLDS_IT } from './lib/corpusRules/bays';
import { pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { syncBodyTasks, taskKeyOf } from './lib/corpusTasks';
import { MERGE_TOO_BIG } from './lib/mergeLoad';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type BodyId = Id<'waterBodies'>;

/** fast-check's runs, scaled by `CORPUS_PROPERTY_RUNS` (1 by default). */
const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));
const TIMEOUT = 60_000 * RUNS;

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

async function person(t: T, subject: string, role: Doc<'profiles'>['role']) {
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

function box(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

/** The write's answer: `null` accepted, else its message. */
const outcome = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: Error) => e.message,
  );

/**
 * One read's answer against the write's: allowed ⇒ accepted; refused ⇒ refused in its words. The
 * merge's weight is the one sentence a read may leave to the write (`leeway`).
 */
function expectSame(
  label: string,
  read: string | null,
  written: string | null,
  leeway: readonly string[] = [],
) {
  if (read === null) {
    if (written !== null && leeway.some((l) => written.includes(l))) return;
    expect(written, `${label}: offered, but the write refused`).toBeNull();
  } else {
    expect(written, `${label}: refused "${read}", but the write accepted`).not.toBeNull();
    expect(written, `${label}: refused in other words`).toContain(read);
  }
}

// ── Duplicates ─────────────────────────────────────────────────────────────────────────────────────

type Draw = 'none' | 'pending' | 'approved' | 'rejected';
type DupSpec = {
  shape: 'pair' | 'solo' | 'sameSource';
  role: 'moderator' | 'admin';
  aState: 'live' | 'removed';
  bState: 'live' | 'merged' | 'mergedStatusOnly' | 'removed' | 'deleted';
  drawA: Draw;
  drawB: Draw;
  unmerging: 'none' | 'a' | 'b';
  aliasesA: number;
  aliasesB: number;
  task: 'open' | 'decided';
};

const draw = fc.constantFrom<Draw>('none', 'none', 'pending', 'approved', 'rejected');
const dupSpec: fc.Arbitrary<DupSpec> = fc.record({
  shape: fc.constantFrom('pair', 'pair', 'pair', 'solo', 'sameSource'),
  role: fc.constantFrom('moderator', 'admin'),
  aState: fc.constantFrom('live', 'live', 'live', 'removed'),
  bState: fc.constantFrom(
    'live',
    'live',
    'live',
    'merged',
    'mergedStatusOnly',
    'removed',
    'deleted',
  ),
  drawA: draw,
  drawB: draw,
  unmerging: fc.constantFrom('none', 'none', 'none', 'a', 'b'),
  // Most below the cap; some pairs whose union passes it.
  aliasesA: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: MAX_MODERATOR_ALIASES })),
  aliasesB: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: MAX_MODERATOR_ALIASES })),
  task: fc.constantFrom('open', 'open', 'open', 'decided'),
});

let dupX = -72;
async function dupBody(t: T, extra: Partial<Doc<'waterBodies'>>): Promise<BodyId> {
  const x = dupX;
  dupX += 0.02;
  const polygon = box(x, 44, x + 0.01, 44.01);
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Moore Reservoir',
      searchText: 'Moore Reservoir',
      type: 'reservoir',
      source: 'osm',
      externalId: `osm/way/${Math.round((x + 100) * 1000)}`,
      polygon,
      bbox: { minLat: 44, minLng: x, maxLat: 44.01, maxLng: x + 0.01 },
      centroid: { lat: 44.005, lng: x + 0.005 },
      surfaceAreaSqM: 900_000,
      dedupStatus: 'clean',
      createdAt: Date.now(),
      displayScore: 0.5,
      ...extra,
      ...(extra.reviewReasons ? { reviewReason: extra.reviewReasons[0] } : {}),
    }),
  );
}

const aliases = (side: string, n: number) =>
  n === 0 ? {} : { moderatorAliases: Array.from({ length: n }, (_, i) => `${side} alias ${i}`) };

/** Patch a drawing's state onto a body (after its tasks were filed: the rule meets it unsynced). */
const drawn = (d: Draw): Partial<Doc<'waterBodies'>> =>
  d === 'none' ? {} : { source: 'user', reviewStatus: d };

/** The world a spec describes; its task, and the two bodies (b `null` for a reason task). */
async function dupWorld(t: T, s: DupSpec) {
  const who = await person(t, `user_${s.role}`, s.role);
  let a: BodyId;
  let b: BodyId | null = null;
  let taskKey: string;
  if (s.shape === 'pair') {
    const a0 = await dupBody(t, {
      reviewReasons: ['duplicate-candidate'],
      ...aliases('A', s.aliasesA),
    });
    const b0 = await dupBody(t, { reviewReasons: ['duplicate-candidate'] });
    [a, b] = a0 < b0 ? [a0, b0] : [b0, a0];
    const [lo, hi] = [a, b];
    await t.run(async (ctx) => {
      await ctx.db.patch(lo, { ...aliases('A', s.aliasesA) });
      await ctx.db.patch(hi, { ...aliases('B', s.aliasesB) });
      await ctx.db.patch(lo, {
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [hi],
        dedupEvidence: [{ otherId: hi, reason: 'catalog-id' }],
      });
      await ctx.db.patch(hi, {
        dedupStatus: 'near_certain',
        duplicateCandidateIds: [lo],
        dedupEvidence: [{ otherId: lo, reason: 'catalog-id' }],
      });
      await syncBodyTasks(ctx, lo);
      await syncBodyTasks(ctx, hi);
    });
    taskKey = pairKeyOf(a, b);
  } else {
    const reason: ReviewReason =
      s.shape === 'solo' ? 'duplicate-candidate' : 'same-source-duplicate';
    a = await dupBody(t, { reviewReasons: [reason], ...aliases('A', s.aliasesA) });
    const lone = a;
    await t.run((ctx) => syncBodyTasks(ctx, lone));
    taskKey = taskKeyOf(reason, a);
  }
  const task = await t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) => q.eq('key', taskKey).eq('status', 'open'))
      .first(),
  );
  if (task === null) throw new Error(`no open task on ${taskKey}`);
  // The states, unsynced: what the rule must answer however far the writer has caught up. Left
  // unsynced on purpose, so the map rows' audit is told (B01-3x): these bodies' rows are behind.
  (globalThis as { __shapeAuditOff?: boolean }).__shapeAuditOff = true;
  const elsewhere = await dupBody(t, {});
  await t.run(async (ctx) => {
    await ctx.db.patch(a, {
      ...drawn(s.drawA),
      ...(s.aState === 'removed' ? { removedAt: Date.now() } : {}),
    });
    if (b !== null) {
      if (s.bState === 'deleted') await ctx.db.delete(b);
      else {
        await ctx.db.patch(b, {
          ...drawn(s.drawB),
          ...(s.bState === 'merged' ? { mergedIntoId: elsewhere, dedupStatus: 'merged' } : {}),
          ...(s.bState === 'mergedStatusOnly' ? { dedupStatus: 'merged' } : {}),
          ...(s.bState === 'removed' ? { removedAt: Date.now() } : {}),
        });
      }
    }
    const side = s.unmerging === 'a' ? a : s.unmerging === 'b' ? b : null;
    if (side !== null && (side !== b || s.bState !== 'deleted')) {
      const row = await ctx.db.insert('moderationActions', {
        action: 'unmerge_waterbody',
        targetType: 'waterbody',
        targetId: side,
        reason: 'running',
        createdAt: Date.now(),
      });
      await ctx.db.patch(side, { unmergeActionId: row });
    }
    if (s.task === 'decided') await ctx.db.patch(task._id, { status: 'decided' });
  });
  return { who, task, a, b };
}

const DUP_VERBS = ['keepA', 'keepB', 'notDuplicates', 'looksRight'] as const;

/** The item's and the row's `can`, as the viewer reads them (`undefined`: not drawn at all). */
async function dupCans(w: Awaited<ReturnType<typeof dupWorld>>) {
  const item = (await w.who.as.query(api.corpusTasks.item, { ref: w.task._id })).item;
  const page = await w.who.as.query(api.corpusTasks.listPage, { lane: 'duplicates' });
  const row = page.rows.find((r) => 'taskId' in r && r.taskId === w.task._id);
  return { item: item?.can, row: row?.can };
}

/** Every verb, in its own world: the reads' answers against the write's. */
async function checkDuplicates(s: DupSpec) {
  for (const verb of DUP_VERBS) {
    const t = harness();
    const w = await dupWorld(t, s);
    const cans = await dupCans(w);
    const written = await outcome(
      w.who.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, { taskId: w.task._id, verb }),
      ),
    );
    const label = `${JSON.stringify(s)} ${verb}`;
    for (const [which, can] of [
      ['item', cans.item],
      ['row', cans.row],
    ] as const) {
      if (can === undefined) continue;
      if (verb in can) {
        // The row leaves the merge's weight to the write; the item weighs it.
        expectSame(
          `${label} ${which}`,
          can[verb] ?? null,
          written,
          which === 'row' ? [MERGE_TOO_BIG] : [],
        );
      } else {
        expect(written, `${label} ${which}: not drawn, but the write accepted`).not.toBeNull();
      }
    }
    if (cans.item !== undefined && cans.row !== undefined) {
      for (const v of DUP_VERBS) {
        if (cans.item[v] === MERGE_TOO_BIG) continue;
        expect(cans.row[v], `${label}: the row and the item differ on ${v}`).toBe(cans.item[v]);
      }
    }
  }
}

describe('Duplicates: every verb a read offers, the write takes — every refusal, in its words', () => {
  test(
    'random pair, solo and Catalog-twice states, moderators and admins',
    async () => {
      await fc.assert(fc.asyncProperty(dupSpec, checkDuplicates), { numRuns: 25 * RUNS });
    },
    TIMEOUT,
  );

  test('pinned: lists over the cap on the lesser side refuse Keep B in the merge’s words', async () => {
    await checkDuplicates({
      shape: 'pair',
      role: 'moderator',
      aState: 'live',
      bState: 'live',
      drawA: 'none',
      drawB: 'none',
      unmerging: 'none',
      aliasesA: MAX_MODERATOR_ALIASES,
      aliasesB: MAX_MODERATOR_ALIASES,
      task: 'open',
    });
  });
});

// ── Orphan bays ────────────────────────────────────────────────────────────────────────────────────

/** The orphan: about 800 × 555 m. */
const BAY = { minLng: -71.985, minLat: 44.005, maxLng: -71.975, maxLat: 44.01 };
const BAY_W = BAY.maxLng - BAY.minLng;
const BAY_H = BAY.maxLat - BAY.minLat;
/** Degrees in a meter, along each axis at the bay's latitude. */
const LNG_M = 1 / 80_000;
const LAT_M = 1 / 111_000;

type Side = 'W' | 'E' | 'S' | 'N';
type Placement = 'inside' | 'partHigh' | 'partLow' | 'touch' | 'near' | 'far';
type CandSpec = {
  side: Side;
  placement: Placement;
  big: boolean;
  cls: WaterBodyClass;
  standing: 'live' | 'removedBefore' | 'removedAfter' | 'mergedAfter';
  score: number;
};
type BaySpec = {
  role: 'moderator' | 'admin';
  measured: boolean;
  cands: CandSpec[];
  /** A bay on the first candidate: of the orphan's name, of another name over it, or far off it. */
  existing: 'none' | 'sameName' | 'overlap' | 'elsewhere';
};

/** How far into (or short of) the bay the candidate's near edge reaches, as a fraction or meters. */
function nearEdge(p: Placement, len: number, mPerDeg: number): number {
  switch (p) {
    case 'inside':
      return len + 0.002;
    case 'partHigh':
      return 0.6 * len;
    case 'partLow':
      return 0.1 * len;
    case 'touch':
      return -15 * mPerDeg;
    case 'near':
      return -45 * mPerDeg;
    case 'far':
      return -400 * mPerDeg;
  }
}

/** The candidate's outline: big reaches far away from the bay; small is a sliver at its middle. */
function candPolygon(c: CandSpec): Polygon {
  const midLat = (BAY.minLat + BAY.maxLat) / 2;
  const midLng = (BAY.minLng + BAY.maxLng) / 2;
  const back = c.big ? 0.03 : 0.003;
  const half = c.big ? null : 0.0005;
  switch (c.side) {
    case 'W': {
      const e = BAY.minLng + nearEdge(c.placement, BAY_W, LNG_M);
      return half === null
        ? box(e - back, BAY.minLat - 0.01, e, BAY.maxLat + 0.01)
        : box(e - back, midLat - half, e, midLat + half);
    }
    case 'E': {
      const w = BAY.maxLng - nearEdge(c.placement, BAY_W, LNG_M);
      return half === null
        ? box(w, BAY.minLat - 0.01, w + back, BAY.maxLat + 0.01)
        : box(w, midLat - half, w + back, midLat + half);
    }
    case 'S': {
      const n = BAY.minLat + nearEdge(c.placement, BAY_H, LAT_M);
      return half === null
        ? box(BAY.minLng - 0.02, n - back, BAY.maxLng + 0.02, n)
        : box(midLng - half, n - back, midLng + half, n);
    }
    case 'N': {
      const s = BAY.maxLat - nearEdge(c.placement, BAY_H, LAT_M);
      return half === null
        ? box(BAY.minLng - 0.02, s, BAY.maxLng + 0.02, s + back)
        : box(midLng - half, s, midLng + half, s + back);
    }
  }
}

const candSpec: fc.Arbitrary<CandSpec> = fc.record({
  side: fc.constantFrom<Side>('W', 'E', 'S', 'N'),
  placement: fc.constantFrom<Placement>('inside', 'partHigh', 'partLow', 'touch', 'near', 'far'),
  big: fc.boolean(),
  cls: fc.constantFrom<WaterBodyClass>('lakePond', 'lakePond', 'lakePond', 'bay'),
  standing: fc.constantFrom('live', 'live', 'live', 'removedBefore', 'removedAfter', 'mergedAfter'),
  score: fc.integer({ min: 1, max: 99 }),
});
const baySpec: fc.Arbitrary<BaySpec> = fc.record({
  role: fc.constantFrom('moderator', 'admin'),
  measured: fc.constantFrom(true, true, true, false),
  cands: fc.array(candSpec, { minLength: 1, maxLength: 3 }),
  existing: fc.constantFrom('none', 'none', 'sameName', 'overlap', 'elsewhere'),
});

/** A body as the import stores it: on the map, its library row and names, its tasks filed. */
async function seedBody(
  t: T,
  name: string,
  polygon: Polygon,
  opts: { type?: WaterBodyClass; reasons?: ReviewReason[]; score?: number } = {},
): Promise<BodyId> {
  const reasons = opts.reasons ?? [];
  const point = representativePoint(polygon);
  const bbox = polygonBBox(polygon);
  const key = `way/${name.replace(/\W/g, '')}${Math.round(bbox.minLat * 1e4)}${Math.round(-bbox.minLng * 1e4)}`;
  return t.run(async (ctx) => {
    const id = await ctx.db.insert('waterBodies', {
      name,
      searchText: name,
      type: opts.type ?? 'lakePond',
      source: 'osm',
      externalId: key,
      osmId: key,
      polygon,
      bbox,
      centroid: point,
      representativePoint: point,
      interiorPoint: point,
      surfaceAreaSqM: surfaceAreaSqM(polygon),
      dedupStatus: 'clean',
      createdAt: Date.now(),
      displayScore: (opts.score ?? 50) / 100,
      minVisibleZoom: 8,
      nameClaims: [{ source: 'osm', value: name }],
      reviewReasons:
        reasons.length > 0 ? REVIEW_REASONS.filter((r) => reasons.includes(r)) : undefined,
      reviewReason: primaryReviewReason(reasons),
    });
    await syncWaterBodyCells(ctx, id, {
      bbox,
      minVisibleZoom: 8,
      listed: true,
      shape: (await ctx.db.get(id)) as ShapeSource,
    });
    await rebuildBodyLibrary(ctx, id);
    await refreshBodyNames(ctx, id);
    await syncBodyTasks(ctx, id);
    return id;
  });
}

const BAY_NAME = 'Hebron Bay';

/** Take a candidate off the map: removed, or merged into a body far away. */
async function standDown(t: T, id: BodyId, how: 'removed' | 'merged', elsewhere: BodyId) {
  await t.run(async (ctx) => {
    await patchBody(
      ctx,
      id,
      how === 'removed'
        ? { removedAt: Date.now(), removalReason: 'landowner_request' }
        : { mergedIntoId: elsewhere, dedupStatus: 'merged' },
    );
    await rebuildBodyLibrary(ctx, id);
  });
}

/** The world a spec describes. */
async function bayWorld(t: T, s: BaySpec) {
  const who = await person(t, `user_${s.role}`, s.role);
  const elsewhere = await seedBody(t, 'Elsewhere Lake', box(-71.5, 44.5, -71.48, 44.52));
  const cands: BodyId[] = [];
  for (const [i, c] of s.cands.entries()) {
    cands.push(
      await seedBody(t, `Candidate ${i}`, candPolygon(c), { type: c.cls, score: c.score }),
    );
  }
  const bay = await seedBody(t, BAY_NAME, box(BAY.minLng, BAY.minLat, BAY.maxLng, BAY.maxLat), {
    type: 'bay',
    reasons: ['bay-without-parent'],
    score: 40,
  });
  // A bay already on the first candidate (the sub-area's own write; refused, there is none).
  let subAreaId: Id<'waterBodySubAreas'> | null = null;
  const first = cands[0] as BodyId;
  if (s.existing !== 'none') {
    const firstPoly = candPolygon(s.cands[0] as CandSpec);
    const fb = polygonBBox(firstPoly);
    const polygon =
      s.existing === 'elsewhere'
        ? box(
            fb.minLng,
            fb.minLat,
            fb.minLng + (fb.maxLng - fb.minLng) / 8,
            fb.minLat + (fb.maxLat - fb.minLat) / 8,
          )
        : box(BAY.minLng - 0.001, BAY.minLat - 0.001, BAY.maxLng + 0.001, BAY.maxLat + 0.001);
    const name =
      s.existing === 'sameName' ? BAY_NAME : s.existing === 'overlap' ? 'East Arm' : 'Far Arm';
    subAreaId = await who.as
      .mutation(api.subAreas.create, { waterBodyId: first, name, polygon })
      .then(
        (r) => r.subAreaId,
        () => null,
      );
  }
  for (const [i, c] of s.cands.entries()) {
    if (c.standing === 'removedBefore')
      await standDown(t, cands[i] as BodyId, 'removed', elsewhere);
  }
  if (s.measured) await t.mutation(internal.corpusTaskJobs.measureBay, { waterBodyId: bay });
  for (const [i, c] of s.cands.entries()) {
    if (c.standing === 'removedAfter') await standDown(t, cands[i] as BodyId, 'removed', elsewhere);
    if (c.standing === 'mergedAfter') await standDown(t, cands[i] as BodyId, 'merged', elsewhere);
  }
  const task = await t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) =>
        q.eq('key', taskKeyOf('bay-without-parent', bay)).eq('status', 'open'),
      )
      .first(),
  );
  if (task === null) throw new Error('no open orphan bay task');
  const holders = await t.run(async (ctx) => (await ctx.db.get(bay))?.bayHolders ?? null);
  return { who, bay, cands, subAreaId, taskId: task._id, holders };
}

type BayWrite =
  | { verb: 'makeBay' | 'bayToLandmark'; cand: number }
  | { verb: 'foldIntoBay'; cand: number };

/** A write run in a fresh world built from the same spec. */
async function freshWrite(s: BaySpec, write: BayWrite): Promise<string | null> {
  const t = harness();
  const w = await bayWorld(t, s);
  if (write.verb === 'foldIntoBay') {
    if (w.subAreaId === null) throw new Error('a fold named with no bay to fold into');
    return outcome(
      w.who.as.mutation(api.corpusBays.foldIntoBay, { taskId: w.taskId, subAreaId: w.subAreaId }),
    );
  }
  return outcome(
    w.who.as.mutation(api.corpusBays[write.verb], {
      taskId: w.taskId,
      parentId: w.cands[write.cand] as BodyId,
    }),
  );
}

/** The rung's own sentences: what only it can say, since the write measures for itself. */
const RUNG_OWN = [BAY_NOT_MEASURED, NOTHING_HOLDS_IT];

async function checkBays(s: BaySpec) {
  const t = harness();
  const w = await bayWorld(t, s);
  const label = JSON.stringify(s);
  const view = await w.who.as.query(api.corpusBays.bayParents, { taskId: w.taskId });
  // (1) Every candidate bayParents answers: each verb as the write answers it.
  for (const c of view.candidates) {
    const index = w.cands.indexOf(c.id);
    expect(index, `${label}: a candidate that isn't one of the world's`).toBeGreaterThanOrEqual(0);
    for (const verb of ['makeBay', 'bayToLandmark'] as const) {
      const written = await freshWrite(s, { verb, cand: index });
      expectSame(`${label} bayParents ${verb} Candidate ${index}`, c[verb], written);
    }
    if (c.existingBay !== null) {
      expect(c.existingBay.id, `${label}: an existing bay that isn't the world's`).toBe(
        w.subAreaId,
      );
      const written = await freshWrite(s, { verb: 'foldIntoBay', cand: index });
      expectSame(`${label} bayParents foldIntoBay Candidate ${index}`, c.foldIntoBay, written);
    }
  }
  // (2) The row's and the item's `can`, for the suggested parent (the best stored holder).
  const page = await w.who.as.query(api.corpusTasks.listPage, { lane: 'orphanBays' });
  const row = page.rows.find((r) => 'taskId' in r && r.taskId === w.taskId);
  const item = (await w.who.as.query(api.corpusTasks.item, { ref: w.taskId })).item;
  expect(row, `${label}: the open task has no row`).toBeDefined();
  const rowCan = row?.can as CorpusCan;
  expect(item?.can, `${label}: the row's and the item's can differ`).toEqual(rowCan);
  const best = w.holders?.[0];
  const bestIndex = best === undefined ? -1 : w.cands.indexOf(best.waterBodyId as BodyId);
  for (const verb of ['makeBay', 'bayToLandmark'] as const satisfies readonly CorpusVerb[]) {
    const read = rowCan[verb] ?? null;
    if (read !== null && RUNG_OWN.includes(read)) continue;
    if (bestIndex < 0) continue;
    const written = await freshWrite(s, { verb, cand: bestIndex });
    // Allowed by the rung, the write may still refuse what only the whole rule sees: the merge's
    // refusals and weight, and the child's own rules (the documented leeway). A sentence the rung
    // gives must be the write's.
    if (read === null) {
      if (written !== null) {
        const fromRung = view.candidates.find((c) => c.id === best?.waterBodyId)?.[verb];
        // The whole rule (bayParents) refuses it too, in the write's words — the leeway is only
        // that the row can't see it, never a sentence the whole rule doesn't say.
        if (typeof fromRung === 'string') expect(written).toContain(fromRung);
      }
    } else {
      expectSame(`${label} row ${verb} suggested Candidate ${bestIndex}`, read, written);
    }
  }
  // The row's fold: offered only where the names meet, and then the write takes it.
  if (rowCan.foldIntoBay === null && bestIndex === 0 && w.subAreaId !== null) {
    expectSame(
      `${label} row foldIntoBay`,
      null,
      await freshWrite(s, { verb: 'foldIntoBay', cand: 0 }),
    );
  }
}

describe('Orphan bays: every candidate bayParents answers, the write answers the same', () => {
  test(
    'random orphans and the water around them, moderators and admins',
    async () => {
      await fc.assert(fc.asyncProperty(baySpec, checkBays), { numRuns: 15 * RUNS });
    },
    TIMEOUT * 2,
  );
});
