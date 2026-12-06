/**
 * **The one writer's re-fit kind, under random histories** (B01-7c, D324). Random sequences of the
 * source events — a campaign moving a lake's shore (the re-fit held back, applied unseen, applied
 * quietly, or the mouth gone stale) and asserting or dropping its name conflict, lake merges and their
 * unmerges, settles by each take and their undos, redraws and mouth saves and their undos, bays
 * delisted and restored, lakes removed and restored — and after every step:
 *
 * - every live review (a bay neither delisted nor on a gone lake, carrying a review or a stale mouth)
 *   has exactly one open `refit` task, on its bay's current lake, in its review's tab; no other bay
 *   has one;
 * - a lake's own sync plans nothing for a re-fit (GR18), and each intake question has its one task;
 * - a bay's question is its side row's (one row a bay; on its lake, the same outcome, unanswered),
 *   and a re-fit the lane would offer lies inside the bay's lake (D10);
 * - an unmerge puts back, with each bay it moves back, the side row its merge replaced (or none, when
 *   the merge wrote the bay its first), so no row of an undone merge is left to stand for a later
 *   review of the same outcome;
 * - a held-back review a campaign asks (again) records that campaign's move: the shore it moved from,
 *   near the bay — the same campaign sent again over a shore that changed only away from the re-fit
 *   included, whose record differs only below the top level;
 * - every count row equals its tally, and the repair finds nothing (bodies, bays and lane counts).
 *
 * `CORPUS_PROPERTY_RUNS` scales the runs (the report runs it at 20×).
 */

import {
  coveredFraction,
  NOTIFICATION_PREF_DEFAULTS,
  refitFacetOf,
  refitOutcomeOf,
  shoreNear,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import type { MultiPolygon, Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { goneBecause } from './lib/corpusTaskKinds/pairs';
import {
  bayTaskDrift,
  bodyTaskDrift,
  CORPUS_TASK_LANES_6A,
  laneCountDrift,
} from './lib/corpusTaskRepair';
import {
  countKeysOf,
  currentRefitRow,
  liveReasons,
  planBodyTasks,
  refitRowStands,
  refitTaskKeyOf,
  taskKeyOf,
} from './lib/corpusTasks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const RUNS = Math.max(1, Number(process.env.CORPUS_PROPERTY_RUNS ?? 1));

function harness() {
  vi.useFakeTimers();
  return convexTest(schema, modules);
}
type T = ReturnType<typeof harness>;

afterEach(() => {
  vi.useRealTimers();
});

function rect(minLng: number, minLat: number, maxLng: number, maxLat: number): number[][] {
  return [
    [minLng, minLat],
    [maxLng, minLat],
    [maxLng, maxLat],
    [minLng, maxLat],
    [minLng, minLat],
  ];
}

/**
 * The lake's shores a campaign sends: as drawn; the east shore 0.05° out (the corner re-fitted
 * quietly), 0.2° out (held back), 0.1° in (applied unseen); and an islet at the west bay's mouth with
 * the west shore moved off it (that mouth stale).
 */
const SHORES: Polygon[] = [
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.5, 45.0)] },
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.45, 45.0)] },
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.3, 45.0)] },
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.6, 45.0)] },
  {
    type: 'Polygon',
    coordinates: [rect(-73.52, 44.02, -72.5, 45.0), rect(-73.502, 44.198, -73.498, 44.202)],
  },
];
/**
 * The second lake's shores (the merges' other side): near the first, the east shore out or not, or
 * where the first lake's held-back shore is (a merge onto it re-derives nothing new: the re-point
 * alone re-homes the task).
 */
const OTHER: Polygon[] = [
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.4, 45.0)] },
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.5, 45.0)] },
  { type: 'Polygon', coordinates: [rect(-73.5, 44.0, -72.3, 45.0)] },
];
const OSM = ['way/1', 'way/2'] as const;
/**
 * An islet near the east bay, inside its old-shore window but north-west of its mouth, away from any
 * re-fit's water: the same campaign sent again with it toggled moves only the shore near the bay.
 */
const NEAR_ISLET = rect(-72.9, 44.4, -72.89, 44.405);
const withIslet = (shore: Polygon, islet: boolean): Polygon =>
  islet ? { type: 'Polygon', coordinates: [...shore.coordinates, NEAR_ISLET] } : shore;

/** The two chord bays drawn on the first lake: its south-east and south-west corners. */
const MOUTHS = [
  {
    a: { lat: 44.2, lng: -72.5 },
    b: { lat: 44.0, lng: -72.7 },
    side: { lat: 44.05, lng: -72.64 },
    sagittaM: 0,
  },
  {
    a: { lat: 44.2, lng: -73.5 },
    b: { lat: 44.0, lng: -73.3 },
    side: { lat: 44.01, lng: -73.49 },
    sagittaM: 0,
  },
];

function record(lake: number, polygon: Polygon, named: boolean) {
  const ring = polygon.coordinates[0] ?? [];
  const lngs = ring.map((p) => p[0] as number);
  const lats = ring.map((p) => p[1] as number);
  const osm = OSM[lake] as string;
  return {
    source: 'osm' as const,
    states: ['VT'],
    externalId: osm,
    osmId: osm,
    name: lake === 0 ? 'The Basin' : 'Inland Sea',
    type: 'lakePond' as const,
    polygon,
    bbox: {
      minLat: Math.min(...lats),
      minLng: Math.min(...lngs),
      maxLat: Math.max(...lats),
      maxLng: Math.max(...lngs),
    },
    centroid: { lat: 44.5, lng: -73.0 },
    surfaceAreaSqM: 7.8e9 + Math.max(...lngs) + lake,
    ...(named ? { reviewReasons: ['name-conflict' as const] } : {}),
    nameClaims: [
      { source: 'nhd' as const, value: lake === 0 ? 'The Basin' : 'Inland Sea' },
      { source: 'osm' as const, value: lake === 0 ? 'Lake Auburn' : 'Big Water' },
    ],
  };
}

type Ev =
  | { k: 'campaign'; shore: number; named: boolean }
  | { k: 'resend' }
  | { k: 'other'; shore: number }
  | { k: 'merge'; into: boolean }
  | { k: 'unmerge'; i: number }
  | { k: 'settle'; bay: number; take: number }
  | { k: 'undo'; i: number }
  | { k: 'redraw'; bay: number; free: boolean }
  | { k: 'removeBay'; bay: number }
  | { k: 'restoreBay'; bay: number }
  | { k: 'removeLake'; lake: number }
  | { k: 'restoreLake'; lake: number };

const ev: fc.Arbitrary<Ev> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      k: fc.constant('campaign' as const),
      shore: fc.nat(SHORES.length - 1),
      named: fc.boolean(),
    }),
  },
  { weight: 2, arbitrary: fc.constant({ k: 'resend' as const }) },
  {
    weight: 1,
    arbitrary: fc.record({ k: fc.constant('other' as const), shore: fc.nat(OTHER.length - 1) }),
  },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('merge' as const), into: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('unmerge' as const), i: fc.nat(3) }) },
  {
    weight: 4,
    arbitrary: fc.record({ k: fc.constant('settle' as const), bay: fc.nat(1), take: fc.nat(3) }),
  },
  { weight: 3, arbitrary: fc.record({ k: fc.constant('undo' as const), i: fc.nat(5) }) },
  {
    weight: 2,
    arbitrary: fc.record({ k: fc.constant('redraw' as const), bay: fc.nat(1), free: fc.boolean() }),
  },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('removeBay' as const), bay: fc.nat(1) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('restoreBay' as const), bay: fc.nat(1) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('removeLake' as const), lake: fc.nat(1) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('restoreLake' as const), lake: fc.nat(1) }) },
);

type Who = { id: Id<'profiles'>; as: ReturnType<T['withIdentity']> };
type World = {
  t: T;
  mod: Who;
  admin: Who;
  bays: Id<'waterBodySubAreas'>[];
  merges: Id<'moderationActions'>[];
  /** Each merge's bays' side rows just before and just after it (`rowKeyOf`, `null`: none). */
  mergeRows: Map<
    Id<'moderationActions'>,
    { before: (string | null)[]; after: (string | null)[]; questions: string[] }
  >;
  /** Settles and redraws, newest last: the undo's candidates. */
  answers: Id<'moderationActions'>[];
  /** The first lake's last campaign: its id, shore and name flag, and whether the islet was sent. */
  last: { id: string; shore: number; named: boolean; islet: boolean };
};

/** A side row as stored, whole (its answer too), or `null`: none. */
const rowKeyOf = (row: Doc<'subAreaRefits'> | null): string | null => {
  if (row === null) return null;
  const { _id: _rowId, _creationTime: _created, ...rest } = row;
  return canonical(rest);
};

/** Each bay's re-fit question now (its review, stale note and settle), in `w.bays` order. */
const bayQuestions = (w: World) =>
  w.t.run(async (ctx) =>
    Promise.all(
      w.bays.map(async (id) => {
        const bay = await ctx.db.get(id);
        return canonical([bay?.mouthReview, bay?.mouthStale, bay?.refitSettled]);
      }),
    ),
  );

/** Each bay's side row now, in `w.bays` order. */
const bayRows = (w: World) =>
  w.t.run(async (ctx) =>
    Promise.all(
      w.bays.map(async (id) =>
        rowKeyOf(
          await ctx.db
            .query('subAreaRefits')
            .withIndex('by_sub_area', (q) => q.eq('subAreaId', id))
            .first(),
        ),
      ),
    ),
  );

/** JSON with every object's keys sorted, at every depth (a replacer array would drop nested keys). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** Each bay's lake now, in `w.bays` order (`undefined` for a bay gone outright). */
const bayLakes = (w: World) =>
  w.t.run(async (ctx) =>
    Promise.all(w.bays.map(async (id) => (await ctx.db.get(id))?.waterBodyId)),
  );

async function person(t: T, subject: string, role: 'moderator' | 'admin'): Promise<Who> {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: { ...NOTIFICATION_PREF_DEFAULTS },
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: Date.now(),
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
}

const lakeOf = (t: T, lake: number) =>
  t.run((ctx) =>
    ctx.db
      .query('waterBodies')
      .withIndex('by_external_id', (q) =>
        q.eq('source', 'osm').eq('externalId', OSM[lake] as string),
      )
      .first(),
  );

async function world(): Promise<World> {
  const t = harness();
  const mod = await person(t, 'user_mod', 'moderator');
  const admin = await person(t, 'user_admin', 'admin');
  await t.mutation(internal.waterBodies.importCanonical, {
    campaignId: 'c-0',
    bodies: [record(0, SHORES[0] as Polygon, true), record(1, OTHER[0] as Polygon, false)],
  });
  const lake = (await lakeOf(t, 0)) as Doc<'waterBodies'>;
  const bays: Id<'waterBodySubAreas'>[] = [];
  for (const [i, mouth] of MOUTHS.entries()) {
    const { subAreaId } = await mod.as.mutation(api.subAreas.createFromChord, {
      waterBodyId: lake._id,
      name: `Bay ${i}`,
      mouth,
    });
    bays.push(subAreaId);
  }
  return {
    t,
    mod,
    admin,
    bays,
    merges: [],
    mergeRows: new Map(),
    answers: [],
    last: { id: 'c-0', shore: 0, named: true, islet: false },
  };
}

/** A refusal (a ConvexError) changes nothing and is part of the history; anything else is a bug. */
async function attempt<R>(run: () => Promise<R>): Promise<R | undefined> {
  try {
    return await run();
  } catch (e) {
    if (!(e instanceof ConvexError)) throw e;
    return undefined;
  }
}

const pick = <X>(xs: readonly X[], i: number): X | undefined =>
  xs.length === 0 ? undefined : xs[i % xs.length];

async function drain(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

let campaigns = 0;

/**
 * What a campaign on the first lake must have recorded: each live bay on it that the campaign asked a
 * held-back review of carries the campaign's id and the shore it moved from, near the bay as it stood
 * (`boxes`, read before the import). Only when the shore moved and the lake is live: a held-back
 * review the campaign didn't re-derive keeps its own record.
 */
async function campaignRecorded(
  w: World,
  before: Doc<'waterBodies'>,
  boxes: (Doc<'waterBodySubAreas'>['bbox'] | undefined)[],
  campaignId: string,
): Promise<string[]> {
  return w.t.run(async (ctx) => {
    const holes: string[] = [];
    const lake = await ctx.db.get(before._id);
    if (!lake || lake.removedAt !== undefined || before.removedAt !== undefined) return holes;
    if (canonical(lake.polygon) === canonical(before.polygon)) return holes;
    for (const [i, id] of w.bays.entries()) {
      const bay = await ctx.db.get(id);
      const box = boxes[i];
      if (!bay || !box || bay.waterBodyId !== lake._id || bay.removedAt !== undefined) continue;
      if (bay.mouth === undefined || refitOutcomeOf(bay) !== 'kept') continue;
      const row = await currentRefitRow(ctx, bay);
      if (row === null) {
        holes.push(`${bay.name}: a held-back review the campaign asked has no row`);
        continue;
      }
      const near = shoreNear(before.polygon as unknown as Polygon | MultiPolygon, box);
      if (
        row.campaignId !== campaignId ||
        canonical(row.shoreBefore) !== canonical(near ?? undefined)
      ) {
        holes.push(`${bay.name}: its held-back review records another campaign's move`);
      }
    }
    return holes;
  });
}

async function apply(w: World, e: Ev): Promise<string[]> {
  const { t } = w;
  switch (e.k) {
    case 'campaign':
    case 'resend':
    case 'other': {
      const lake = e.k === 'other' ? 1 : 0;
      const body = await lakeOf(t, lake);
      // A merged-away record is the survivor's now: the import would re-create it, which is
      // another story (the import's own suites); skipped here.
      if (!body || body.mergedIntoId !== undefined) return [];
      if (e.k === 'other') {
        await t.mutation(internal.waterBodies.importCanonical, {
          campaignId: `c-${++campaigns}`,
          bodies: [record(lake, OTHER[e.shore] as Polygon, false)],
        });
        return [];
      }
      // A campaign moves the shore; the last one sent again toggles the islet near the east bay.
      w.last =
        e.k === 'campaign'
          ? { id: `c-${++campaigns}`, shore: e.shore, named: e.named, islet: false }
          : { ...w.last, islet: !w.last.islet };
      const shore = withIslet(SHORES[w.last.shore] as Polygon, w.last.islet);
      const boxes = await t.run((ctx) =>
        Promise.all(w.bays.map(async (id) => (await ctx.db.get(id))?.bbox)),
      );
      await t.mutation(internal.waterBodies.importCanonical, {
        campaignId: w.last.id,
        bodies: [record(lake, shore, w.last.named)],
      });
      return campaignRecorded(w, body, boxes, w.last.id);
    }
    case 'merge': {
      const a = await lakeOf(t, 0);
      const b = await lakeOf(t, 1);
      if (!a || !b) return [];
      const [survivor, loser] = e.into ? [b, a] : [a, b];
      const before = await bayRows(w);
      const questions = await bayQuestions(w);
      const r = await attempt(() =>
        w.mod.as.mutation(api.waterBodies.merge, { survivorId: survivor._id, loserId: loser._id }),
      );
      if (r) {
        w.merges.push(r.actionId);
        w.mergeRows.set(r.actionId, { before, after: await bayRows(w), questions });
      }
      await drain(t);
      return [];
    }
    case 'unmerge': {
      const actionId = pick(w.merges, e.i);
      if (!actionId) return [];
      const lakesBefore = await bayLakes(w);
      const merged = await t.run((ctx) =>
        Promise.all(
          w.bays.map(
            async (id) =>
              (
                await ctx.db
                  .query('subAreaRefits')
                  .withIndex('by_sub_area', (q) => q.eq('subAreaId', id))
                  .first()
              )?.cause === 'merge',
          ),
        ),
      );
      // A refusal and a void result read alike from `attempt`: the flag tells them apart.
      const undone = { ok: false };
      await attempt(async () => {
        await w.mod.as.mutation(api.undo.run, { actionId, reason: 'Not the same' });
        undone.ok = true;
      });
      await drain(t);
      if (!undone.ok) return [];
      // No bay the unmerge moved back keeps a row its merge wrote on the lake it left, answered or
      // not; and each has the side row it had before the merge, when the merge replaced or wrote it,
      // whenever its question went back too or its row was still a merge's. (A question written since
      // with a row of its own, a campaign's stale mouth say, keeps that row.)
      const lakesAfter = await bayLakes(w);
      const rows = await bayRows(w);
      const questions = await bayQuestions(w);
      const recorded = w.mergeRows.get(actionId);
      const holes: string[] = [];
      await t.run(async (ctx) => {
        for (const [i, bay] of w.bays.entries()) {
          const was = lakesBefore[i];
          if (was === undefined || was === lakesAfter[i]) continue;
          const row = await ctx.db
            .query('subAreaRefits')
            .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay))
            .first();
          if (row !== null && row.cause === 'merge' && row.waterBodyId === was) {
            holes.push(`Bay ${i}: the unmerge left its merge's row behind`);
          }
          if (
            recorded &&
            recorded.before[i] !== recorded.after[i] &&
            (questions[i] === recorded.questions[i] || merged[i]) &&
            rows[i] !== recorded.before[i]
          ) {
            holes.push(`Bay ${i}: the unmerge didn't put back the row its merge replaced`);
          }
        }
      });
      return holes;
    }
    case 'settle': {
      const bay = w.bays[e.bay] as Id<'waterBodySubAreas'>;
      const task = await t.run((ctx) =>
        ctx.db
          .query('corpusTasks')
          .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(bay)).eq('status', 'open'))
          .first(),
      );
      if (!task) return [];
      const take = (['refit', 'drawn', 'reclip', 'asIs'] as const)[e.take] as 'refit';
      const r = await attempt(() =>
        w.mod.as.mutation(api.corpusRefits.settleRefit, { taskId: task._id, take }),
      );
      if (r) w.answers.push(r.actionId);
      await drain(t);
      return [];
    }
    case 'undo': {
      const actionId = pick(w.answers, e.i);
      if (!actionId) return [];
      await attempt(() => w.mod.as.mutation(api.undo.run, { actionId, reason: 'Back' }));
      await drain(t);
      return [];
    }
    case 'redraw': {
      const bay = (await t.run((ctx) =>
        ctx.db.get(w.bays[e.bay] as Id<'waterBodySubAreas'>),
      )) as Doc<'waterBodySubAreas'> | null;
      if (!bay) return [];
      const before = await t.run(
        async (ctx) =>
          (
            await ctx.db
              .query('moderationActions')
              .withIndex('by_target', (q) =>
                q.eq('targetType', 'waterBodySubArea').eq('targetId', bay._id),
              )
              .order('desc')
              .first()
          )?._id,
      );
      if (e.free || bay.mouth === undefined) {
        await attempt(() =>
          w.mod.as.mutation(api.subAreas.redraw, {
            subAreaId: bay._id,
            polygon: bay.polygon as never,
          }),
        );
      } else {
        await attempt(() =>
          w.mod.as.mutation(api.subAreas.updateChord, {
            subAreaId: bay._id,
            mouth: bay.mouth as never,
          }),
        );
      }
      const after = await t.run(
        async (ctx) =>
          (
            await ctx.db
              .query('moderationActions')
              .withIndex('by_target', (q) =>
                q.eq('targetType', 'waterBodySubArea').eq('targetId', bay._id),
              )
              .order('desc')
              .first()
          )?._id,
      );
      if (after !== undefined && after !== before) w.answers.push(after);
      await drain(t);
      return [];
    }
    case 'removeBay':
    case 'restoreBay': {
      const subAreaId = w.bays[e.bay] as Id<'waterBodySubAreas'>;
      await attempt(() =>
        e.k === 'removeBay'
          ? w.mod.as.mutation(api.subAreas.remove, { subAreaId })
          : w.mod.as.mutation(api.subAreas.restore, { subAreaId }),
      );
      await drain(t);
      return [];
    }
    case 'removeLake':
    case 'restoreLake': {
      const body = await lakeOf(t, e.lake);
      if (!body || body.mergedIntoId !== undefined) return [];
      await attempt(() =>
        e.k === 'removeLake'
          ? w.admin.as.mutation(api.waterBodies.remove, { waterBodyId: body._id, reason: 'junk' })
          : w.admin.as.mutation(api.waterBodies.restore, { waterBodyId: body._id }),
      );
      await drain(t);
      return [];
    }
  }
}

/** What the invariants find wrong: each a sentence, so a failing step names its hole. */
async function invariants(t: T): Promise<string[]> {
  return t.run(async (ctx) => {
    const holes: string[] = [];
    const bodies = await ctx.db.query('waterBodies').collect();
    const bays = await ctx.db.query('waterBodySubAreas').collect();
    const tasks = await ctx.db.query('corpusTasks').collect();
    const counts = await ctx.db.query('corpusTaskCounts').collect();
    const sideRows = await ctx.db.query('subAreaRefits').collect();
    const open = tasks.filter((x) => x.status === 'open');
    const byId = new Map(bodies.map((b) => [b._id as string, b]));
    for (const bay of bays) {
      const lake = byId.get(bay.waterBodyId) ?? null;
      const outcome = refitOutcomeOf(bay);
      const asks = bay.removedAt === undefined && goneBecause(lake) === null && outcome !== null;
      const mine = open.filter((x) => x.key === refitTaskKeyOf(bay._id));
      if (asks) {
        if (mine.length !== 1) holes.push(`${bay.name}: ${mine.length} open re-fits, asks`);
        const [task] = mine;
        if (task && task.waterBodyId !== bay.waterBodyId)
          holes.push(`${bay.name}: task not re-homed`);
        if (task && task.facet !== refitFacetOf(outcome))
          holes.push(`${bay.name}: task in ${task.facet}`);
      } else if (mine.length > 0) {
        holes.push(`${bay.name}: ${mine.length} open re-fits, asks nothing`);
      }
      // The independent review's widening. The question a bay asks on its lake is its side row's: an
      // undo that put an older question back over a newer one leaves the two disagreeing. And a re-fit
      // the lane would offer lies inside the lake (D10). No row is excused: an unmerge puts back the
      // row its merge replaced with the bay (checked at the unmerge), so none is left behind.
      const rows = sideRows.filter((r) => r.subAreaId === bay._id);
      if (rows.length > 1) holes.push(`${bay.name}: ${rows.length} side rows`);
      const [row] = rows;
      if (outcome !== null && row !== undefined && row.waterBodyId === bay.waterBodyId) {
        if (row.outcome !== outcome) {
          holes.push(`${bay.name}: asks ${outcome}, its side row says ${row.outcome}`);
        } else if (row.settledAt !== undefined) {
          holes.push(`${bay.name}: asks ${outcome}, its side row is answered`);
        }
      }
      if (
        asks &&
        outcome === 'kept' &&
        row !== undefined &&
        refitRowStands(row, bay, outcome) &&
        row.notKept !== undefined &&
        lake !== null &&
        coveredFraction(row.notKept as unknown as Polygon, lake.polygon as unknown as Polygon) <
          1 - 1e-6
      ) {
        holes.push(`${bay.name}: its re-fit on offer runs outside its lake`);
      }
    }
    for (const body of bodies) {
      for (const reason of liveReasons(body)) {
        const key = taskKeyOf(reason, body._id);
        const n = open.filter((x) => x.key === key).length;
        if (n !== 1) holes.push(`${key}: ${n} open tasks`);
      }
      const plan = await planBodyTasks(ctx, body._id);
      const kinds = [...plan.leave, ...plan.refresh].map((x) => x.task.kind);
      if (kinds.includes('refit')) holes.push(`${body.name}: its own sync plans a re-fit`);
    }
    const tally = new Map<string, number>();
    for (const task of tasks) {
      for (const key of countKeysOf(task)) tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    const stored = new Map<string, number>();
    for (const row of counts) stored.set(row.key, (stored.get(row.key) ?? 0) + row.count);
    for (const key of new Set([...tally.keys(), ...stored.keys()])) {
      if ((stored.get(key) ?? 0) !== (tally.get(key) ?? 0)) {
        holes.push(`count ${key}: ${stored.get(key) ?? 0}, tally ${tally.get(key) ?? 0}`);
      }
    }
    for (const body of bodies) {
      const drift = await bodyTaskDrift(ctx, body._id);
      if (drift.length > 0) holes.push(`repair finds ${drift.join(',')} on ${body.name}`);
    }
    for (const bay of bays) {
      const drift = await bayTaskDrift(ctx, bay._id);
      if (drift.length > 0) holes.push(`repair finds ${drift.join(',')} on ${bay.name}`);
    }
    for (const lane of CORPUS_TASK_LANES_6A) {
      if ((await laneCountDrift(ctx, lane)).length > 0)
        holes.push(`repair finds counts on ${lane}`);
    }
    return holes;
  });
}

async function run(events: Ev[]): Promise<World> {
  const w = await world();
  expect(await invariants(w.t), 'after the first load').toEqual([]);
  for (const [n, e] of events.entries()) {
    const holes = [...(await apply(w, e)), ...(await invariants(w.t))];
    if (holes.length > 0) {
      throw new Error(`after step ${n} (${JSON.stringify(e)}):\n${holes.join('\n')}`);
    }
  }
  return w;
}

describe('the re-fit kind, under random histories', () => {
  test.each(['first', 'second', 'third', 'fourth'])(
    'after every step, every live review has its one task on its bay’s lake (%s draw)',
    async () => {
      const histories = fc.array(ev, { minLength: 8, maxLength: 24 });
      await fc.assert(
        fc.asyncProperty(histories, async (events) => {
          await run(events);
        }),
        {
          numRuns: 5 * RUNS,
          endOnFailure: true,
        },
      );
    },
    240_000 * RUNS,
  );
});

describe('the re-fit kind, pinned histories', () => {
  test('an unmerge takes its merge’s row with it, so a later merge carrying the bay back finds none', async () => {
    // fast-check's counterexample (seed -1820243201, path 4, shrunk), from before the unmerge put the
    // row back: the merge wrote Bay 0 a `kept` row against the survivor's shore, its unmerge left it
    // there, and the second merge onto the survivor (re-fitting quietly, asking nothing new) brought
    // the bay back to it while the bay asked the campaign's `refitted`.
    const steps: Ev[] = [
      { k: 'campaign', shore: 2, named: false },
      { k: 'campaign', shore: 0, named: false },
      { k: 'merge', into: true },
      { k: 'unmerge', i: 0 },
      { k: 'settle', bay: 0, take: 0 },
      { k: 'merge', into: false },
      { k: 'campaign', shore: 1, named: false },
      { k: 'removeLake', lake: 0 },
      { k: 'unmerge', i: 1 },
      { k: 'undo', i: 0 },
      { k: 'merge', into: true },
    ];
    const w = await run(steps.slice(0, 4));
    const bay0 = w.bays[0] as Id<'waterBodySubAreas'>;
    const { bay, row, read } = await w.t.run(async (ctx) => {
      const bay = (await ctx.db.get(bay0)) as Doc<'waterBodySubAreas'>;
      const row = await ctx.db
        .query('subAreaRefits')
        .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay0))
        .first();
      return { bay, row, read: await currentRefitRow(ctx, bay) };
    });
    // The unmerge put back the campaign's own row with the campaign's review: it reads as its own.
    expect(refitOutcomeOf(bay)).toBe('refitted');
    expect(row).toMatchObject({
      waterBodyId: bay.waterBodyId,
      outcome: 'refitted',
      cause: 'campaign',
    });
    expect(row?.settledAt).toBeUndefined();
    expect(read?._id).toBe(row?._id);
    // And the whole history holds every invariant, the unmerges' included.
    await run(steps);
  });

  test('a merge’s row answered since still goes with its unmerge', async () => {
    // fast-check's (seed -1459689245, path 194, shrunk), against the first cut of the guard: the
    // re-fit taken on the survivor answered the merge's row, and the unmerge left it there.
    const w = await run([
      { k: 'campaign', shore: 2, named: false },
      { k: 'merge', into: true },
      { k: 'settle', bay: 0, take: 0 },
      { k: 'unmerge', i: 0 },
    ]);
    const bay0 = w.bays[0] as Id<'waterBodySubAreas'>;
    const { bay, rows } = await w.t.run(async (ctx) => ({
      bay: (await ctx.db.get(bay0)) as Doc<'waterBodySubAreas'>,
      rows: await ctx.db
        .query('subAreaRefits')
        .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay0))
        .collect(),
    }));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cause: 'campaign', waterBodyId: bay.waterBodyId });
  });

  test('held back, merged away and re-homed, settled as drawn, unmerged, undone', async () => {
    await run([
      { k: 'campaign', shore: 2, named: true },
      { k: 'merge', into: true },
      { k: 'settle', bay: 0, take: 1 },
      { k: 'unmerge', i: 0 },
      { k: 'undo', i: 0 },
    ]);
  });

  test('held back, merged onto the same shore: the re-point alone re-homes the task', async () => {
    await run([
      { k: 'campaign', shore: 2, named: false },
      { k: 'other', shore: 2 },
      { k: 'merge', into: true },
      { k: 'unmerge', i: 0 },
    ]);
  });

  test('applied unseen, redrawn by hand, the redraw undone, the lake removed and restored', async () => {
    await run([
      { k: 'campaign', shore: 3, named: false },
      { k: 'redraw', bay: 0, free: true },
      { k: 'undo', i: 0 },
      { k: 'removeLake', lake: 0 },
      { k: 'restoreLake', lake: 0 },
    ]);
  });

  test('a stale mouth kept trimmed, undone, then the bay delisted and the shore moved back', async () => {
    await run([
      { k: 'campaign', shore: 4, named: true },
      { k: 'settle', bay: 1, take: 2 },
      { k: 'undo', i: 0 },
      { k: 'removeBay', bay: 1 },
      { k: 'campaign', shore: 0, named: false },
      { k: 'restoreBay', bay: 1 },
    ]);
  });
});
