/**
 * **A re-fit's answer undone is exact** (B01-7c, the independent review): for each of `settleRefit`'s
 * takes and for a Body console redraw or mouth save that answered a review (GR24), a census of every
 * table before the answer equals the census after its undo — the bay (outline, mouth and its side,
 * review, stale note, `refitSettled`), its side row (`subAreaRefits`, `settledAt`), the task, the
 * count rows, cells and every derived table — with only the audit trail added. Then the undos after
 * an intervening edit (the bay renamed or redrawn, the lake's shore moved again, the lake merged or
 * removed): refused with nothing written, or correct — never half.
 */

import { NOTIFICATION_PREF_DEFAULTS } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { drainLibraryQueue, rebuildBodyLibrary } from './lib/bodyLibrary';
import { refreshBodyNames } from './lib/bodyNames';
import { recomputeBodySummary } from './lib/bodySummary';
import { REFIT_NOT_OFFERED } from './lib/corpusRules/refits';
import { countKeysOf, refitTaskKeyOf } from './lib/corpusTasks';
import { undoState } from './lib/undo';
import { REFIT_ASKED_AGAIN, REFIT_SHORE_MOVED } from './lib/undoHandlersCorpus';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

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
const lakeAt = (maxLng: number): Polygon => ({
  type: 'Polygon',
  coordinates: [rect(-73.5, 44.0, maxLng, 45.0)],
});
/** 0.2° out: held back. 0.1° in: applied unseen. An islet at the west mouth: stale. */
const HELD_BACK = lakeAt(-72.3);
const APPLIED = lakeAt(-72.6);
const STALE: Polygon = {
  type: 'Polygon',
  coordinates: [rect(-73.52, 44.02, -72.5, 45.0), rect(-73.502, 44.198, -73.498, 44.202)],
};
const CORNER = {
  a: { lat: 44.2, lng: -72.5 },
  b: { lat: 44.0, lng: -72.7 },
  side: { lat: 44.05, lng: -72.64 },
  sagittaM: 0,
};
const WEST = {
  a: { lat: 44.2, lng: -73.5 },
  b: { lat: 44.0, lng: -73.3 },
  side: { lat: 44.01, lng: -73.49 },
  sagittaM: 0,
};

async function person(t: T, subject: string, role: 'moderator' | 'admin') {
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

function reimport(t: T, polygon: Polygon, campaignId: string, osm = 'way/1') {
  const ring = polygon.coordinates[0] ?? [];
  const lngs = ring.map((p) => p[0] as number);
  const lats = ring.map((p) => p[1] as number);
  return t.mutation(internal.waterBodies.importCanonical, {
    campaignId,
    bodies: [
      {
        source: 'osm' as const,
        states: ['VT'],
        externalId: osm,
        osmId: osm,
        name: osm === 'way/1' ? 'Lake Champlain' : 'Inland Sea',
        type: 'lakePond' as const,
        polygon,
        bbox: {
          minLat: Math.min(...lats),
          minLng: Math.min(...lngs),
          maxLat: Math.max(...lats),
          maxLng: Math.max(...lngs),
        },
        centroid: { lat: 44.5, lng: -73.0 },
        surfaceAreaSqM: 7.8e9 + Math.max(...lngs) + (osm === 'way/1' ? 0 : 1),
      },
    ],
  });
}

/**
 * The scheduled chains run, and every derived cache made current as the crons leave it between writes
 * (7b's census's `quiesce`): each body's card summary, names list and library row, the queue drained.
 */
async function drain(t: T) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await t.run(async (ctx) => {
    for (const b of await ctx.db.query('waterBodies').collect()) {
      await recomputeBodySummary(ctx, b._id);
      await refreshBodyNames(ctx, b._id);
    }
  });
  for (;;) {
    const { more } = await t.run((ctx) => drainLibraryQueue(ctx, 4));
    if (!more) break;
  }
  await t.run(async (ctx) => {
    for (const b of await ctx.db.query('waterBodies').collect()) {
      await rebuildBodyLibrary(ctx, b._id);
    }
  });
}

const lakeIdOf = async (t: T, osm: string) =>
  (
    (await t.run((ctx) =>
      ctx.db
        .query('waterBodies')
        .withIndex('by_external_id', (q) => q.eq('source', 'osm').eq('externalId', osm))
        .first(),
    )) as Doc<'waterBodies'>
  )._id;

/** The lake and a chord bay on it, whose review `shore` raises; the open task. */
async function asked(shore: Polygon, mouth = CORNER) {
  const t = harness();
  const mod = await person(t, 'mod', 'moderator');
  const admin = await person(t, 'admin', 'admin');
  await reimport(t, lakeAt(-72.5), 'campaign-base');
  const lake = await lakeIdOf(t, 'way/1');
  const { subAreaId: bay } = await mod.as.mutation(api.subAreas.createFromChord, {
    waterBodyId: lake,
    name: 'Corner Bay',
    mouth,
  });
  await drain(t);
  await reimport(t, shore, 'campaign-2026-10-12');
  await drain(t);
  const task = await t.run((ctx) =>
    ctx.db
      .query('corpusTasks')
      .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(bay)).eq('status', 'open'))
      .first(),
  );
  if (task === null) throw new Error('no re-fit asked');
  return { t, mod, admin, lake, bay, taskId: task._id };
}

// ── The census (7b's `corpusUndoCensus`, narrowed to what a re-fit touches) ─────────────────────────

const AUDIT_TABLES = new Set<string>(['moderationActions', 'auditBodyLinks', 'auditSnapshots']);
const DELTA_COUNT_TABLES: Record<string, (row: Record<string, unknown>) => string> = {
  corpusTaskCounts: (r) => String(r.key),
  bodyLibraryCounts: (r) => `${String(r.lane)}|${String(r.scope)}|${String(r.key)}`,
};
const CLOCK_FIELDS = new Set<string>([
  '_creationTime',
  'updatedAt',
  'refreshedAt',
  'builtAt',
  'computedAt',
  'syncedAt',
  'at',
  'lastSeenAt',
  'queuedAt',
  'enqueuedAt',
  'measuredAt',
  'rebuiltAt',
  'changedAsc',
  'changedDesc',
  'changedAt',
  'staleAt',
  'refreshAt',
  // The bay's last geometry write: an answer and its undo each write the outline back.
  'geometryUpdatedAt',
]);

type Census = Map<string, Map<string, string>>;

function canon(value: unknown): string {
  return JSON.stringify(value, (key, v) => {
    if (CLOCK_FIELDS.has(key)) return undefined;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v).sort(([x], [y]) => x.localeCompare(y)));
    }
    return v;
  });
}

async function census(t: T): Promise<Census> {
  const out: Census = new Map();
  for (const table of Object.keys(schema.tables) as TableNames[]) {
    const rows = (await t.run(
      async (ctx) => await ctx.db.query(table).collect(),
    )) as unknown as Record<string, unknown>[];
    const keyOf = DELTA_COUNT_TABLES[table];
    if (keyOf !== undefined) {
      const sums = new Map<string, number>();
      for (const r of rows) sums.set(keyOf(r), (sums.get(keyOf(r)) ?? 0) + Number(r.count));
      out.set(
        table,
        new Map([...sums].filter(([, n]) => n !== 0).map(([k, n]) => [`sum:${k}`, String(n)])),
      );
      continue;
    }
    out.set(table, new Map(rows.map((r) => [r._id as string, canon(r)])));
  }
  return out;
}

/** Every row that moved, but the audit trail's new rows; a row deleted and re-inserted as it was is the same. */
function diffCensus(before: Census, after: Census): string[] {
  const out: string[] = [];
  const strip = (s: string) => {
    const o = JSON.parse(s) as Record<string, unknown>;
    delete o._id;
    return JSON.stringify(o);
  };
  for (const [table, rowsBefore] of before) {
    const rowsAfter = after.get(table) ?? new Map<string, string>();
    const gone: string[] = [];
    const born: string[] = [];
    for (const [id, b] of rowsBefore) {
      const a = rowsAfter.get(id);
      if (a === undefined) gone.push(strip(b));
      else if (a !== b) out.push(`${table} ~${id}: ${b} → ${a}`);
    }
    for (const [id, a] of rowsAfter) {
      if (rowsBefore.has(id) || AUDIT_TABLES.has(table)) continue;
      born.push(strip(a));
    }
    for (const g of gone) {
      const i = born.indexOf(g);
      if (i >= 0) born.splice(i, 1);
      else out.push(`${table} -: ${g}`);
    }
    for (const b of born) out.push(`${table} +: ${b}`);
  }
  return out;
}

async function expectCountsTally(t: T) {
  const all = await t.run((ctx) => ctx.db.query('corpusTasks').collect());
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
  const open = all.filter((x) => x.status === 'open').map((x) => x.key);
  expect(open.length, `open keys: ${open.join(', ')}`).toBe(new Set(open).size);
}

const undo = async (t: T, as: Awaited<ReturnType<typeof person>>['as'], actionId: string) => {
  await as.mutation(api.undo.run, {
    actionId: actionId as Id<'moderationActions'>,
    reason: 'Undo for the census',
  });
  await drain(t);
};

/** An undo either throws with the census untouched, or succeeds with the tallies whole. */
async function undoWholeOrNothing(
  t: T,
  as: Awaited<ReturnType<typeof person>>['as'],
  actionId: Id<'moderationActions'>,
): Promise<string | null> {
  const before = await census(t);
  try {
    await as.mutation(api.undo.run, { actionId, reason: 'Undo after an edit' });
  } catch (error) {
    expect(diffCensus(before, await census(t))).toEqual([]);
    return String(error);
  }
  await drain(t);
  await expectCountsTally(t);
  return null;
}

// ── Each answer, undone to the census it started from ─────────────────────────────────────────────

describe('a re-fit’s answer undone returns every table to its census', () => {
  test.each([
    ['held back, the re-fit taken', HELD_BACK, CORNER, 'refit'],
    ['held back, kept as drawn', HELD_BACK, CORNER, 'drawn'],
    ['applied unseen, the re-fit kept', APPLIED, CORNER, 'refit'],
    ['a stale mouth, the trimmed outline kept', STALE, WEST, 'reclip'],
  ] as const)('%s', async (_name, shore, mouth, take) => {
    const { t, mod, taskId } = await asked(shore, mouth);
    const before = await census(t);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take });
    await drain(t);
    expect(diffCensus(before, await census(t)).length).toBeGreaterThan(0);
    await undo(t, mod.as, actionId);
    expect(diffCensus(before, await census(t))).toEqual([]);
    await expectCountsTally(t);
  });

  test('a review with no side row, kept as it is', async () => {
    const { t, mod, bay, taskId } = await asked(HELD_BACK);
    await t.run(async (ctx) => {
      for (const row of await ctx.db
        .query('subAreaRefits')
        .withIndex('by_sub_area', (q) => q.eq('subAreaId', bay))
        .collect()) {
        await ctx.db.delete(row._id);
      }
    });
    const before = await census(t);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'asIs',
    });
    await drain(t);
    await undo(t, mod.as, actionId);
    expect(diffCensus(before, await census(t))).toEqual([]);
  });

  test.each([
    ['a free-drawn redraw', true],
    ['a mouth save', false],
  ] as const)('%s that answered a held-back review (GR24)', async (_name, free) => {
    const { t, mod, bay } = await asked(HELD_BACK);
    const current = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    const before = await census(t);
    if (free) {
      await mod.as.mutation(api.subAreas.redraw, {
        subAreaId: bay,
        polygon: current.polygon as never,
      });
    } else {
      await mod.as.mutation(api.subAreas.updateChord, {
        subAreaId: bay,
        mouth: current.mouth as never,
      });
    }
    await drain(t);
    const row = await t.run(async (ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'waterBodySubArea').eq('targetId', bay))
        .order('desc')
        .first(),
    );
    expect(diffCensus(before, await census(t)).length).toBeGreaterThan(0);
    await undo(t, mod.as, (row as Doc<'moderationActions'>)._id);
    expect(diffCensus(before, await census(t))).toEqual([]);
    await expectCountsTally(t);
  });
});

// ── Undo after an intervening edit: refused cleanly, or correct — never half ───────────────────────

describe('a re-fit’s answer undone after an intervening edit', () => {
  test.each(['refit', 'drawn'] as const)(
    'settled (%s), the bay renamed since: overtaken, nothing written',
    async (take) => {
      const { t, mod, bay, taskId } = await asked(HELD_BACK);
      const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take });
      await mod.as.mutation(api.subAreas.rename, { subAreaId: bay, name: 'Renamed Bay' });
      expect(await undoWholeOrNothing(t, mod.as, actionId)).not.toBeNull();
    },
  );

  test('settled, the bay redrawn since: overtaken, nothing written', async () => {
    const { t, mod, bay, taskId } = await asked(HELD_BACK);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'drawn',
    });
    const now = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    await mod.as.mutation(api.subAreas.redraw, { subAreaId: bay, polygon: now.polygon as never });
    await drain(t);
    expect(await undoWholeOrNothing(t, mod.as, actionId)).not.toBeNull();
  });

  test.each([
    ['asked again (the shore further out)', lakeAt(-72.2)],
    ['followed quietly (the shore a little out)', lakeAt(-72.25)],
    ['the shore back where it was drawn', lakeAt(-72.5)],
    ['the bay applied unseen', APPLIED],
  ])('settled each way, then a campaign re-derives the bay: %s', async (_name, shore) => {
    for (const take of ['refit', 'drawn'] as const) {
      const { t, mod, taskId } = await asked(HELD_BACK);
      const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take });
      await drain(t);
      await reimport(t, shore, 'campaign-2026-12-01');
      await drain(t);
      await undoWholeOrNothing(t, mod.as, actionId);
    }
  });

  test.each([true, false])(
    'settled, the lake merged (into the other: %s), then undone, then unmerged',
    async (into) => {
      for (const take of ['refit', 'drawn'] as const) {
        const { t, mod, lake, taskId } = await asked(HELD_BACK);
        await reimport(t, lakeAt(-72.4), 'campaign-other', 'way/2');
        const other = await lakeIdOf(t, 'way/2');
        const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, { taskId, take });
        await drain(t);
        const [survivorId, loserId] = into ? [other, lake] : [lake, other];
        const merge = await mod.as.mutation(api.waterBodies.merge, { survivorId, loserId });
        await drain(t);
        const refused = await undoWholeOrNothing(t, mod.as, actionId);
        await mod.as.mutation(api.undo.run, { actionId: merge.actionId, reason: 'Not the same' });
        await drain(t);
        await expectCountsTally(t);
        void refused;
      }
    },
  );

  test('settled, the lake removed since: refused, nothing written; restored, refused or whole', async () => {
    const { t, mod, admin, lake, taskId } = await asked(HELD_BACK);
    const { actionId } = await mod.as.mutation(api.corpusRefits.settleRefit, {
      taskId,
      take: 'refit',
    });
    await admin.as.mutation(api.waterBodies.remove, { waterBodyId: lake, reason: 'junk' });
    await drain(t);
    expect(await undoWholeOrNothing(t, mod.as, actionId)).not.toBeNull();
    await admin.as.mutation(api.waterBodies.restore, { waterBodyId: lake });
    await drain(t);
    await undoWholeOrNothing(t, mod.as, actionId);
  });

  /**
   * Found by this suite: a mouth save's undo after a later campaign asked the bay a new question put
   * the question the save had answered back over the new one — a held-back review on a bay whose side
   * row and outline said *applied unseen* — and decided the new question `redrawn` by the undo's row.
   * Refused now, as a settle's undo is, with nothing written. (A free-drawn redraw drops the mouth, so
   * no campaign asks that bay again.)
   */
  test.each([
    ['held back again', lakeAt(-71.9)],
    ['applied unseen', lakeAt(-72.5)],
    ['applied unseen, a little less', lakeAt(-72.45)],
  ] as const)(
    'a mouth save that answered a review, undone after a campaign asked again (%s)',
    async (_name, shore) => {
      const { t, mod, bay } = await asked(HELD_BACK);
      const current = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
      await mod.as.mutation(api.subAreas.updateChord, {
        subAreaId: bay,
        mouth: current.mouth as never,
      });
      await drain(t);
      const row = (await t.run(async (ctx) =>
        ctx.db
          .query('moderationActions')
          .withIndex('by_target', (q) => q.eq('targetType', 'waterBodySubArea').eq('targetId', bay))
          .order('desc')
          .first(),
      )) as Doc<'moderationActions'>;
      await reimport(t, shore, 'campaign-2026-12-01');
      await drain(t);
      const asking = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
      expect(asking.mouthReview ?? asking.mouthStale).toBeDefined();
      expect(await undoWholeOrNothing(t, mod.as, row._id)).toContain(REFIT_ASKED_AGAIN);
      // History says so too: the line offers no Undo.
      const state = await t.run(async (ctx) =>
        undoState(
          ctx,
          (await ctx.db.get(mod.id)) as Doc<'profiles'>,
          (await ctx.db.get(row._id)) as Doc<'moderationActions'>,
          'one',
        ),
      );
      expect(state).toEqual({ state: 'unavailable', why: REFIT_ASKED_AGAIN });
    },
  );
});

/**
 * Found by the widened property (seed -321052735): a free-drawn redraw answered a held-back review, a
 * campaign then moved the shore (re-clipping the now free-drawn bay plainly, asking nothing), and the
 * redraw's undo put the review and its side row back — a re-fit fitted to the old shore, on offer
 * against the new one, reaching past it (D10). A redraw that answered a question records the shore it
 * answered against; its undo is refused once the shore has moved, as a settle's is.
 */
describe('a redraw that answered a review, undone after the shore moved quietly', () => {
  test.each([
    ['a free-drawn redraw, the shore moved further out', true, lakeAt(-72.25)],
    ['a mouth save, the shore followed a little further out', false, lakeAt(-72.25)],
  ] as const)('%s: refused, nothing written', async (_name, free, shore) => {
    const { t, mod, bay } = await asked(HELD_BACK);
    const current = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    if (free) {
      await mod.as.mutation(api.subAreas.redraw, {
        subAreaId: bay,
        polygon: current.polygon as never,
      });
    } else {
      await mod.as.mutation(api.subAreas.updateChord, {
        subAreaId: bay,
        mouth: current.mouth as never,
      });
    }
    await drain(t);
    const row = (await t.run(async (ctx) =>
      ctx.db
        .query('moderationActions')
        .withIndex('by_target', (q) => q.eq('targetType', 'waterBodySubArea').eq('targetId', bay))
        .order('desc')
        .first(),
    )) as Doc<'moderationActions'>;
    await reimport(t, shore, 'campaign-2026-12-01');
    await drain(t);
    const quiet = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    expect(quiet.mouthReview ?? quiet.mouthStale).toBeUndefined();
    expect(await undoWholeOrNothing(t, mod.as, row._id)).toContain(REFIT_SHORE_MOVED);
  });
});

/**
 * Found by this suite: a merge re-derives a moved bay against the survivor's shore and replaces its side
 * row; the unmerge puts the bay and its earlier review back on its own lake but not the row it
 * replaced, so a held-back review read the survivor's re-fit as its own — and *Take the re-fit* wrote
 * an outline reaching 0.2° past the lake's shore (D10). A side row stands only for a bay on the lake it
 * was derived against: here the review offers *Keep as it is*, and nothing is written outside the lake.
 */
describe('a side row derived against another lake', () => {
  /** Held back, then merged into a lake whose shore runs further: the merge writes its own row. */
  async function mergedFurther() {
    const w = await asked(HELD_BACK);
    const { t, mod, lake } = w;
    const [own] = await t.run((ctx) => ctx.db.query('subAreaRefits').collect());
    await reimport(t, lakeAt(-72.1), 'campaign-other', 'way/2');
    const other = await lakeIdOf(t, 'way/2');
    const merge = await mod.as.mutation(api.waterBodies.merge, {
      survivorId: other,
      loserId: lake,
    });
    await drain(t);
    const [moved] = await t.run((ctx) => ctx.db.query('subAreaRefits').collect());
    expect(moved).toMatchObject({ cause: 'merge', outcome: 'kept', waterBodyId: other });
    return { ...w, own: own as Doc<'subAreaRefits'>, merge };
  }
  const openTask = (
    t: Awaited<ReturnType<typeof mergedFurther>>['t'],
    bay: Id<'waterBodySubAreas'>,
  ) =>
    t.run(
      async (ctx) =>
        (await ctx.db
          .query('corpusTasks')
          .withIndex('by_key', (q) => q.eq('key', refitTaskKeyOf(bay)).eq('status', 'open'))
          .first()) as Doc<'corpusTasks'>,
    );

  test('unmerged: the review comes back with its own row, and its own re-fit is offered', async () => {
    const { t, mod, lake, bay, own, merge } = await mergedFurther();
    await mod.as.mutation(api.undo.run, { actionId: merge.actionId, reason: 'Not the same' });
    await drain(t);
    const back = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    expect(back).toMatchObject({ waterBodyId: lake, mouthReview: { outcome: 'kept' } });
    const rows = await t.run((ctx) => ctx.db.query('subAreaRefits').collect());
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cause: 'campaign', waterBodyId: lake, at: own.at });
    const task = await openTask(t, bay);
    const item = await mod.as.query(api.corpusTasks.item, { ref: task._id });
    expect(JSON.stringify(item)).not.toContain('-72.1');
    // The lake's own re-fit, inside its shore (D10).
    await mod.as.mutation(api.corpusRefits.settleRefit, { taskId: task._id, take: 'refit' });
    const taken = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    expect(taken.bbox.maxLng).toBeLessThanOrEqual(-72.3);
    expect(taken.bbox.maxLng).toBeGreaterThan(-72.5);
  });

  test('a merge recorded before its change set kept the row: the re-fit is not offered', async () => {
    const { t, mod, lake, bay, merge } = await mergedFurther();
    // As a change set from before `refitRowsBefore`: the unmerge has no row to put back.
    await t.run(async (ctx) => {
      const [part, ...more] = await ctx.db
        .query('auditSnapshots')
        .withIndex('by_action', (q) => q.eq('actionId', merge.actionId))
        .collect();
      expect(more).toEqual([]);
      const { refitRowsBefore, ...older } = (part as Doc<'auditSnapshots'>).payload as {
        refitRowsBefore?: unknown[];
      };
      expect(refitRowsBefore).toHaveLength(1);
      await ctx.db.patch((part as Doc<'auditSnapshots'>)._id, { payload: older });
    });
    await mod.as.mutation(api.undo.run, { actionId: merge.actionId, reason: 'Not the same' });
    await drain(t);
    const back = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    expect(back).toMatchObject({ waterBodyId: lake, mouthReview: { outcome: 'kept' } });
    const task = await openTask(t, bay);
    await expect(
      mod.as.mutation(api.corpusRefits.settleRefit, { taskId: task._id, take: 'refit' }),
    ).rejects.toThrow(REFIT_NOT_OFFERED.takeRefit);
    const item = await mod.as.query(api.corpusTasks.item, { ref: task._id });
    expect(JSON.stringify(item)).not.toContain('-72.1');
    // The question can still be closed, and the bay stays inside its lake.
    await mod.as.mutation(api.corpusRefits.settleRefit, { taskId: task._id, take: 'asIs' });
    const kept = (await t.run((ctx) => ctx.db.get(bay))) as Doc<'waterBodySubAreas'>;
    expect(kept.bbox.maxLng).toBeLessThanOrEqual(-72.3);
  });
});
