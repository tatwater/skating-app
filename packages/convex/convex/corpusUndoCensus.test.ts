/**
 * **Undo is exact** (B01-7b): for each of the Duplicates and Orphan bays decisions, a census of every
 * table before the decision equals the census after its undo — bodies (reasons, settles, flags and
 * their evidence, holders, search text), tasks on both bodies, the count rows, sub-areas, landmarks,
 * reports and their sub-area stamps, the library rows and every derived table — with only the audit
 * trail (the decision's row and its undo's) and the fold's child, kept as a removed tombstone, added.
 * Then the undos after an intervening edit (refused cleanly or correct, never half-undone), the redo
 * after an undo (no twin task) and the undo of an undo where one is offered.
 *
 * The world is loaded through `importCanonical`, as a campaign stores it, so the derived rows (cells,
 * library rows, names, tasks, counts) are the writer's own and not a fixture's.
 */

import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Doc, Id, TableNames } from './_generated/dataModel';
import { drawnNow } from './corpusDrawn.testing';
import { drainLibraryQueue, rebuildBodyLibrary } from './lib/bodyLibrary';
import { refreshBodyNames } from './lib/bodyNames';
import { recomputeBodySummary } from './lib/bodySummary';
import { pairKeyOf } from './lib/corpusTaskKinds/pairs';
import { countKeysOf, taskKeyOf } from './lib/corpusTasks';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');
const harness = () => convexTest(schema, modules);
type T = ReturnType<typeof harness>;
type As = ReturnType<T['withIdentity']>;
type BodyId = Id<'waterBodies'>;

const NOW = Date.UTC(2026, 10, 28, 12);

afterEach(() => {
  vi.useRealTimers();
});

// ── Geometry ────────────────────────────────────────────────────────────────────────────────────────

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

/** The lake, about 1.6 × 2.2 km. */
const LAKE = box(-72, 44, -71.98, 44.02);
/** An orphan bay half inside the lake's east shore. */
const BAY = box(-71.985, 44.005, -71.975, 44.01);
/** Two catalogs' drawings of one pond, overlapping most of each other, well away from the lake. */
const POND_A = box(-71.9, 44.1, -71.89, 44.11);
const POND_B = box(-71.8995, 44.1003, -71.8893, 44.1102);
/** A pond flagged as a duplicate with no partner (a solo question). */
const SOLO = box(-71.7, 44.2, -71.695, 44.205);
/** A third pond, for a later merge of a partner elsewhere. */
const OTHER = box(-71.6, 44.3, -71.595, 44.305);

function bboxOf(p: Polygon) {
  const ring = p.coordinates[0] ?? [];
  const lngs = ring.map((c) => c[0] as number);
  const lats = ring.map((c) => c[1] as number);
  return {
    minLng: Math.min(...lngs),
    minLat: Math.min(...lats),
    maxLng: Math.max(...lngs),
    maxLat: Math.max(...lats),
  };
}

type Rec = {
  osmId: string;
  name: string;
  polygon: Polygon;
  type?: Doc<'waterBodies'>['type'];
  reviewReasons?: Doc<'waterBodies'>['reviewReasons'];
  duplicateOf?: { osmId: string }[];
};

function record(r: Rec) {
  const b = bboxOf(r.polygon);
  const latM = (b.maxLat - b.minLat) * 111_000;
  const lngM = (b.maxLng - b.minLng) * 111_000 * Math.cos((44 * Math.PI) / 180);
  return {
    source: 'osm' as const,
    states: ['NH'],
    externalId: r.osmId,
    osmId: r.osmId,
    name: r.name,
    type: r.type ?? ('lakePond' as const),
    polygon: r.polygon,
    bbox: b,
    centroid: { lat: (b.minLat + b.maxLat) / 2, lng: (b.minLng + b.maxLng) / 2 },
    surfaceAreaSqM: Math.round(latM * lngM),
    ...(r.reviewReasons !== undefined ? { reviewReasons: r.reviewReasons } : {}),
    ...(r.duplicateOf !== undefined ? { duplicateOf: r.duplicateOf } : {}),
  };
}

const RECORDS: Rec[] = [
  { osmId: 'way/1', name: 'Newfound Lake', polygon: LAKE },
  {
    osmId: 'way/2',
    name: 'Hebron Bay',
    polygon: BAY,
    type: 'bay',
    reviewReasons: ['bay-without-parent'],
  },
  {
    osmId: 'way/3',
    name: 'Mirror Pond',
    polygon: POND_A,
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: [{ osmId: 'way/4' }],
  },
  {
    osmId: 'way/4',
    name: 'Mirror Pond',
    polygon: POND_B,
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: [{ osmId: 'way/3' }],
  },
  {
    osmId: 'way/5',
    name: 'Lonely Pond',
    polygon: SOLO,
    reviewReasons: ['duplicate-candidate'],
    duplicateOf: [],
  },
  { osmId: 'way/6', name: 'Other Pond', polygon: OTHER },
];

const load = (t: T, recs: Rec[] = RECORDS) =>
  t.mutation(internal.waterBodies.importCanonical, { bodies: recs.map(record) });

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

async function person(t: T, subject: string, role: Doc<'profiles'>['role'] = 'moderator') {
  const id = await t.run((ctx) =>
    ctx.db.insert('profiles', {
      clerkUserId: subject,
      displayName: `${subject} Test-Person`,
      username: subject,
      driveTimePrefMinutes: 60,
      profileVisibility: 'public' as const,
      notificationPrefs: NOTIF_PREFS,
      dateOfBirth: Date.UTC(1990, 0, 1),
      reputationPoints: 0,
      role,
      status: 'active' as const,
      createdAt: NOW,
    }),
  );
  return { id, as: t.withIdentity({ subject }) };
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

function must<V>(value: V | null | undefined): V {
  if (value === null || value === undefined) throw new Error('expected a value');
  return value;
}

/** Every scheduled function run to the end (the measure, the library queue, an unmerge's pages). */
async function drain(t: T) {
  vi.useFakeTimers({ now: Date.now() });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  vi.useRealTimers();
}

const seedReport = (
  t: T,
  waterBodyId: BodyId,
  authorId: Id<'profiles'>,
  point: { lat: number; lng: number },
) =>
  t.run((ctx) =>
    ctx.db.insert('reports', {
      authorId,
      waterBodyId,
      point,
      pointPlaced: true,
      skateEndTime: NOW - 1_800_000,
      reportTime: NOW,
      source: 'native' as const,
      iceTypes: [{ type: 'black_ice' as const }],
      surfaceTags: [],
      photoIds: [],
      moderationStatus: 'visible' as const,
      hazardIdsCreated: [],
      createdAt: NOW,
      updatedAt: NOW,
    }),
  );

type World = {
  mod: { id: Id<'profiles'>; as: As };
  lake: BodyId;
  bay: BodyId;
  a: BodyId;
  b: BodyId;
  solo: BodyId;
  other: BodyId;
  reports: { bay: Id<'reports'>; a: Id<'reports'>; b: Id<'reports'>; lake: Id<'reports'> };
};

/** The world as a campaign leaves it, measured and drained, with a report on each body that moves. */
async function world(t: T): Promise<World> {
  const mod = await person(t, 'user_mod');
  await load(t);
  const lake = (await bodyOf(t, 'way/1'))._id;
  const bay = (await bodyOf(t, 'way/2'))._id;
  const a0 = (await bodyOf(t, 'way/3'))._id;
  const b0 = (await bodyOf(t, 'way/4'))._id;
  const [a, b] = a0 < b0 ? [a0, b0] : [b0, a0];
  const solo = (await bodyOf(t, 'way/5'))._id;
  const other = (await bodyOf(t, 'way/6'))._id;
  const reports = {
    bay: await seedReport(t, bay, mod.id, { lat: 44.0075, lng: -71.982 }),
    a: await seedReport(t, a, mod.id, { lat: 44.105, lng: -71.895 }),
    b: await seedReport(t, b, mod.id, { lat: 44.1051, lng: -71.8951 }),
    lake: await seedReport(t, lake, mod.id, { lat: 44.01, lng: -71.99 }),
  };
  await t.mutation(internal.corpusTaskJobs.measureBay, { waterBodyId: bay, force: true });
  await drain(t);
  await quiesce(t);
  return { mod, lake, bay, a, b, solo, other, reports };
}

/**
 * Every derived cache made current, as the crons leave it between writes: each body's card summary,
 * its names list and its library row, and the library queue drained. A census taken before this would
 * read the decision's own inline refreshes as a change.
 */
async function quiesce(t: T) {
  await t.run(async (ctx) => {
    const bodies = await ctx.db.query('waterBodies').collect();
    for (const b of bodies) {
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

const taskOn = (t: T, key: string) =>
  t.run(async (ctx) =>
    must(
      (
        await ctx.db
          .query('corpusTasks')
          .withIndex('by_key', (q) => q.eq('key', key))
          .collect()
      ).sort((x, y) => y._creationTime - x._creationTime)[0],
    ),
  );

const pairTask = (t: T, w: World) => taskOn(t, pairKeyOf(w.a, w.b));
const bayTask = (t: T, w: World) => taskOn(t, taskKeyOf('bay-without-parent', w.bay));
const soloTask = (t: T, w: World) => taskOn(t, taskKeyOf('duplicate-candidate', w.solo));

// ── The census ──────────────────────────────────────────────────────────────────────────────────────

/** The audit trail: a decision and its undo each add rows here, by design. */
const AUDIT_TABLES = new Set<string>(['moderationActions', 'auditBodyLinks', 'auditSnapshots']);

/**
 * Count tables whose rows are deltas (several rows a key, summed by readers): compared by each key's
 * sum, a key summing to zero the same as no row.
 */
const DELTA_COUNT_TABLES: Record<string, (row: Record<string, unknown>) => string> = {
  corpusTaskCounts: (r) => String(r.key),
  bodyLibraryCounts: (r) => `${String(r.lane)}|${String(r.scope)}|${String(r.key)}`,
};

/**
 * A task filed and left by the decision's own transaction (`filedAt === leftAt`): never open to any
 * reader and counted nowhere. Compared by its own test (`a decision leaves no task born and left …`),
 * so the census of everything else stays exact.
 */
const bornAndLeft = (row: Record<string, unknown>) =>
  row.status === 'left' && row.filedAt !== undefined && row.filedAt === row.leftAt;

/** A fold's child: created by the decision, removed (a tombstone, `removedAt`) by its undo. */
const CHILD_TABLES = new Set<string>(['waterBodySubAreas', 'bodyLandmarks']);

/**
 * Fields a write stamps with the clock, never content: a row rewritten to the same content carries a
 * new one. Compared nowhere; every other field is compared exactly.
 */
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
  // The library's *Changed* sort (a decision and its undo are both changes, by D226's rule) and the
  // geo facts' stale stamp (a geometry write marks them stale for the job): clocks, not content.
  'changedAsc',
  'changedDesc',
  'changedAt',
  'staleAt',
  // A card summary's next due time: now plus its window.
  'refreshAt',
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

/** Every table's rows by id, clock fields dropped, keys sorted. */
async function census(t: T): Promise<Census> {
  const out: Census = new Map();
  for (const table of Object.keys(schema.tables) as TableNames[]) {
    const rows = await t.run(async (ctx) => await ctx.db.query(table).collect());
    const keyOf = DELTA_COUNT_TABLES[table];
    if (keyOf !== undefined) {
      const sums = new Map<string, number>();
      for (const r of rows as unknown as Record<string, unknown>[]) {
        sums.set(keyOf(r), (sums.get(keyOf(r)) ?? 0) + Number(r.count));
      }
      out.set(
        table,
        new Map(
          [...sums]
            .filter(([, n]) => n !== 0)
            .map(([k, n]) => [`sum:${k}`, JSON.stringify({ _id: `sum:${k}`, count: n })]),
        ),
      );
      continue;
    }
    out.set(
      table,
      new Map(
        (rows as unknown as Record<string, unknown>[])
          .filter((r) => !(table === 'corpusTasks' && bornAndLeft(r)))
          .map((r) => [r._id as string, canon(r)]),
      ),
    );
  }
  return out;
}

type Diff = { table: string; id: string; before: string | null; after: string | null };

/**
 * Every row that differs, except the audit trail's new rows and a fold's child left removed. Rows
 * deleted and re-inserted with the same content (a cell, a library row, a count row, rebuilt) are
 * matched by content, not id.
 */
function diffCensus(before: Census, after: Census): Diff[] {
  const out: Diff[] = [];
  for (const [table, rowsBefore] of before) {
    const rowsAfter = after.get(table) ?? new Map<string, string>();
    const strip = (s: string) => {
      const o = JSON.parse(s) as Record<string, unknown>;
      delete o._id;
      return JSON.stringify(o);
    };
    const goneByContent = new Map<string, number>();
    const newByContent = new Map<string, number>();
    const changed: Diff[] = [];
    for (const [id, b] of rowsBefore) {
      const a = rowsAfter.get(id);
      if (a === undefined) {
        goneByContent.set(strip(b), (goneByContent.get(strip(b)) ?? 0) + 1);
        changed.push({ table, id, before: b, after: null });
      } else if (a !== b) changed.push({ table, id, before: b, after: a });
    }
    for (const [id, a] of rowsAfter) {
      if (rowsBefore.has(id)) continue;
      if (AUDIT_TABLES.has(table)) continue;
      if (CHILD_TABLES.has(table) && (JSON.parse(a) as { removedAt?: number }).removedAt) continue;
      newByContent.set(strip(a), (newByContent.get(strip(a)) ?? 0) + 1);
      changed.push({ table, id, before: null, after: a });
    }
    for (const d of changed) {
      // A row deleted and re-inserted as it was is the same row.
      const key =
        d.after === null ? strip(must(d.before)) : d.before === null ? strip(d.after) : null;
      if (key !== null && (goneByContent.get(key) ?? 0) > 0 && (newByContent.get(key) ?? 0) > 0) {
        continue;
      }
      out.push(d);
    }
  }
  return out;
}

/** A census with every row's `searchText` dropped (it is derived from the fields compared). */
function searchTextless(c: Census): Census {
  return new Map(
    [...c].map(([table, rows]) => [
      table,
      new Map(
        [...rows].map(([id, row]) => {
          const o = JSON.parse(row) as Record<string, unknown>;
          delete o.searchText;
          return [id, JSON.stringify(o)];
        }),
      ),
    ]),
  );
}

/** The census diff, readable in a failure: table, id and the fields that moved. */
function describeDiff(diffs: Diff[]): string[] {
  return diffs.map((d) => {
    if (d.before === null) return `${d.table} +${d.id}: ${d.after}`;
    if (d.after === null) return `${d.table} -${d.id}: ${d.before}`;
    const b = JSON.parse(d.before) as Record<string, unknown>;
    const a = JSON.parse(d.after) as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
      (k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]),
    );
    return `${d.table} ~${d.id}: ${fields
      .map((f) => `${f}: ${JSON.stringify(b[f])} → ${JSON.stringify(a[f])}`)
      .join('; ')}`;
  });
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
}

/** At most one open task per key, anywhere. */
async function expectNoTwins(t: T) {
  const open = (await t.run((ctx) => ctx.db.query('corpusTasks').collect())).filter(
    (x) => x.status === 'open',
  );
  const keys = open.map((x) => x.key);
  expect(keys.length, `open keys: ${keys.join(', ')}`).toBe(new Set(keys).size);
}

/** An undo run, its scheduled pages drained, and the derived caches' queued refreshes run (the crons'). */
const undo = async (w: World, actionId: Id<'moderationActions'>, t: T) => {
  await w.mod.as.mutation(api.undo.run, { actionId, reason: 'Undo for the census' });
  await drain(t);
  await quiesce(t);
};

// ── The eight decisions, each undone to the census it started from ──────────────────────────────────

type Decide = (t: T, w: World) => Promise<{ actionId: Id<'moderationActions'> }>;

const VERBS: [string, Decide][] = [
  [
    'Keep A',
    async (t, w) =>
      w.mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: (await pairTask(t, w))._id,
          verb: 'keepA',
        }),
      ),
  ],
  [
    'Keep B',
    async (t, w) =>
      w.mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: (await pairTask(t, w))._id,
          verb: 'keepB',
        }),
      ),
  ],
  [
    'Not duplicates',
    async (t, w) =>
      w.mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: (await pairTask(t, w))._id,
          verb: 'notDuplicates',
          reason: 'Two ponds',
        }),
      ),
  ],
  [
    'Looks right',
    async (t, w) =>
      w.mod.as.mutation(
        api.corpusDuplicates.decideDuplicate,
        await drawnNow(t, {
          taskId: (await soloTask(t, w))._id,
          verb: 'looksRight',
        }),
      ),
  ],
  [
    'Make a bay',
    async (t, w) =>
      w.mod.as.mutation(api.corpusBays.makeBay, {
        taskId: (await bayTask(t, w))._id,
        parentId: w.lake,
      }),
  ],
  [
    'Demote to landmark',
    async (t, w) =>
      w.mod.as.mutation(api.corpusBays.bayToLandmark, {
        taskId: (await bayTask(t, w))._id,
        parentId: w.lake,
      }),
  ],
  [
    'Not a bay',
    async (t, w) =>
      w.mod.as.mutation(
        api.corpusBays.notABay,
        await drawnNow(t, {
          shown: 'bay',
          taskId: (await bayTask(t, w))._id,
          bodyClass: 'lakePond',
        }),
      ),
  ],
];

/** The lake's own bay over the orphan, of another name (D323's overlap half). */
const EXISTING_ARM = box(-71.99, 44.004, -71.98, 44.011);

async function existingArm(t: T, w: World): Promise<Id<'waterBodySubAreas'>> {
  const { subAreaId } = await w.mod.as.mutation(api.subAreas.create, {
    waterBodyId: w.lake,
    name: 'East Arm',
    polygon: EXISTING_ARM,
  });
  await drain(t);
  return subAreaId;
}

describe('each decision, undone, leaves every table as it found it', () => {
  test.each(VERBS)('%s', async (_name, decide) => {
    const t = harness();
    const w = await world(t);
    const before = await census(t);
    const { actionId } = await decide(t, w);
    await drain(t);
    // The decision moved something (the census can see it).
    expect(diffCensus(before, await census(t)).length).toBeGreaterThan(0);
    await undo(w, actionId, t);
    expect(describeDiff(diffCensus(before, await census(t)))).toEqual([]);
    await expectCountsTally(t);
    await expectNoTwins(t);
  });

  test('Fold into an existing bay', async () => {
    const t = harness();
    const w = await world(t);
    const subAreaId = await existingArm(t, w);
    const before = await census(t);
    const { actionId } = await w.mod.as.mutation(api.corpusBays.foldIntoBay, {
      taskId: (await bayTask(t, w))._id,
      subAreaId,
    });
    await drain(t);
    // The orphan's report, inside the arm, is stamped under it on the lake.
    const stamped = await t.run((ctx) =>
      ctx.db
        .query('reportSubAreas')
        .filter((q) => q.eq(q.field('reportId'), w.reports.bay))
        .collect(),
    );
    expect(stamped.map((s) => s.subAreaId)).toContain(subAreaId);
    await undo(w, actionId, t);
    expect(describeDiff(diffCensus(before, await census(t)))).toEqual([]);
    await expectCountsTally(t);
    await expectNoTwins(t);
  });
});

// ── A fold moves no moderator list onto the lake (the governor's ruling) ────────────────────────────

/**
 * A moderator's lists on a body, through their own writers: an alias and a link. (A pinned town
 * needs a loaded town; the fold leaves pins exactly as it leaves these — one branch in the merge.)
 */
async function withLists(t: T, w: World, id: BodyId, tag: string) {
  await w.mod.as.mutation(api.waterBodies.setAliases, {
    waterBodyId: id,
    aliases: [`${tag} Alias`],
  });
  await w.mod.as.mutation(api.waterBodies.setReferenceLinks, {
    waterBodyId: id,
    links: [{ label: `${tag} page`, url: `https://example.org/${tag.toLowerCase()}` }],
  });
  await drain(t);
}
const listsOf = async (t: T, id: BodyId) => {
  const b = must(await get(t, id));
  return {
    aliases: b.moderatorAliases ?? [],
    pins: b.moderatorTownKeys ?? [],
    links: b.referenceLinks ?? [],
  };
};

/** Each fold verb: its setup (the lake's own arm, for the third), then the decision. */
const FOLDS: [
  string,
  (t: T, w: World) => Promise<() => Promise<{ actionId: Id<'moderationActions'> }>>,
][] = [
  ['Make a bay', async (t, w) => () => must(VERBS.find(([n]) => n === 'Make a bay'))[1](t, w)],
  [
    'Demote to landmark',
    async (t, w) => () => must(VERBS.find(([n]) => n === 'Demote to landmark'))[1](t, w),
  ],
  [
    'Fold into an existing bay',
    async (t, w) => {
      const subAreaId = await existingArm(t, w);
      return async () =>
        w.mod.as.mutation(api.corpusBays.foldIntoBay, {
          taskId: (await bayTask(t, w))._id,
          subAreaId,
        });
    },
  ],
];

describe('a fold leaves the orphan’s moderator lists on it, never on the lake', () => {
  test.each(FOLDS)(
    '%s: the lake’s lists stay its own; undone, every table as it was',
    async (_n, setup) => {
      const t = harness();
      const w = await world(t);
      await withLists(t, w, w.lake, 'Lake');
      await withLists(t, w, w.bay, 'Orphan');
      const decide = await setup(t, w);
      await quiesce(t);
      const before = await census(t);
      const lakeBefore = await listsOf(t, w.lake);
      const orphanBefore = await listsOf(t, w.bay);
      const { actionId } = await decide();
      await drain(t);
      expect(must(await get(t, w.bay)).mergedIntoId).toBe(w.lake);
      expect(await listsOf(t, w.lake)).toEqual(lakeBefore);
      // The orphan keeps its own on its tombstone (nothing reads them; the unmerge has nothing to move).
      expect(await listsOf(t, w.bay)).toEqual(orphanBefore);
      await undo(w, actionId, t);
      expect(describeDiff(diffCensus(before, await census(t)))).toEqual([]);
      await expectCountsTally(t);
      await expectNoTwins(t);
    },
  );

  test('a plain merge (Keep A) still unions them onto the survivor, and its undo takes them apart', async () => {
    const t = harness();
    const w = await world(t);
    await withLists(t, w, w.a, 'Keeper');
    await withLists(t, w, w.b, 'Loser');
    await quiesce(t);
    const before = await census(t);
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (await pairTask(t, w))._id,
        verb: 'keepA',
      }),
    );
    await drain(t);
    const kept = await listsOf(t, w.a);
    expect(kept.aliases).toEqual(['Keeper Alias', 'Loser Alias']);
    expect(kept.links.map((l) => l.url)).toEqual([
      'https://example.org/keeper',
      'https://example.org/loser',
    ]);
    await undo(w, actionId, t);
    expect(describeDiff(diffCensus(before, await census(t)))).toEqual([]);
  });
});

describe('a decision and its undo leave no task born and left in one transaction', () => {
  test.each(VERBS)('%s', async (_name, decide) => {
    const t = harness();
    const w = await world(t);
    const junkNow = async () =>
      (await t.run((ctx) => ctx.db.query('corpusTasks').collect())).filter((x) =>
        bornAndLeft(x as unknown as Record<string, unknown>),
      );
    // The load's own (a record's solo question, filed before its partner resolved in the same
    // batch) are the import's, not this decision's.
    const before = new Set((await junkNow()).map((x) => x._id));
    const { actionId } = await decide(t, w);
    await drain(t);
    const decided = (await junkNow()).filter((x) => !before.has(x._id));
    await undo(w, actionId, t);
    const undone = (await junkNow()).filter(
      (x) => !before.has(x._id) && !decided.some((d) => d._id === x._id),
    );
    expect({
      decision: decided.map((x) => `${x.key} (${String(x.leftBecause)})`),
      undo: undone.map((x) => `${x.key} (${String(x.leftBecause)})`),
    }).toEqual({ decision: [], undo: [] });
  });
});

// ── Redo after undo, and the undo of an undo ────────────────────────────────────────────────────────

describe('decided again after its undo', () => {
  test.each(VERBS)('%s: the same task decided again, no twin beside it', async (_name, decide) => {
    const t = harness();
    const w = await world(t);
    const first = await decide(t, w);
    await drain(t);
    await undo(w, first.actionId, t);
    const second = await decide(t, w);
    await drain(t);
    expect(second.actionId).not.toBe(first.actionId);
    await expectNoTwins(t);
    await expectCountsTally(t);
    // And undone again, to the same open task.
    await undo(w, second.actionId, t);
    await expectNoTwins(t);
    await expectCountsTally(t);
  });

  test('an undo is not itself undoable to a twin: History offers its row nothing that files one', async () => {
    const t = harness();
    const w = await world(t);
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (await pairTask(t, w))._id,
        verb: 'notDuplicates',
      }),
    );
    await undo(w, actionId, t);
    const redup = must(
      await t.run((ctx) =>
        ctx.db
          .query('moderationActions')
          .withIndex('by_undoes', (q) => q.eq('undoesActionId', actionId))
          .first(),
      ),
    );
    expect(redup.action).toBe('redup_bodies');
    const history = await w.mod.as.query(api.moderation.listActions, {
      targetType: 'waterbody',
      targetId: w.a,
    });
    const offered = history.find((r) => r.id === redup._id)?.undo;
    if (offered?.state === 'available') {
      // Undoing the redup dismisses the pair again: the task decided, nothing open twice.
      await undo(w, redup._id, t);
      await expectNoTwins(t);
      await expectCountsTally(t);
      expect(must(await get(t, w.a)).duplicateCandidateIds ?? []).not.toContain(w.b);
    } else {
      expect(offered?.state).not.toBe('available');
    }
  });
});

const get = <K extends 'waterBodies' | 'corpusTasks' | 'waterBodySubAreas' | 'bodyLandmarks'>(
  t: T,
  id: Id<K>,
) => t.run((ctx) => ctx.db.get(id));

// ── Undo after an intervening edit: refused cleanly, or correct — never half-undone ─────────────────

/**
 * An undo either throws (and then the census is exactly what it was before the attempt) or succeeds
 * (and the question is open again, once). Returns which.
 */
async function undoWholeOrNothing(t: T, w: World, actionId: Id<'moderationActions'>) {
  const before = await census(t);
  try {
    await w.mod.as.mutation(api.undo.run, { actionId, reason: 'Undo after an edit' });
  } catch (error) {
    expect(describeDiff(diffCensus(before, await census(t)))).toEqual([]);
    return { refused: String(error) };
  }
  await drain(t);
  await expectNoTwins(t);
  await expectCountsTally(t);
  return { refused: null };
}

// ── Two overlapping decisions, the earlier undone first (an undo reverses only its own delta) ─────

/** A third pond overlapping B, and a second orphan bay inside the lake's west shore. */
const POND_C = box(-71.8994, 44.1004, -71.8892, 44.1103);
const BAY_2 = box(-71.9995, 44.012, -71.995, 44.016);

type World2 = World & { c: BodyId; bay2: BodyId };

/** The census world, plus C paired with B (B now in two pairs) and a second orphan in the lake. */
async function world2(t: T): Promise<World2> {
  const w = await world(t);
  const bRec = must(RECORDS.find((r) => r.osmId === 'way/4'));
  await load(t, [
    { ...bRec, duplicateOf: [{ osmId: 'way/3' }, { osmId: 'way/7' }] },
    {
      osmId: 'way/7',
      name: 'Mirror Pond',
      polygon: POND_C,
      reviewReasons: ['duplicate-candidate'],
      duplicateOf: [{ osmId: 'way/4' }],
    },
    {
      osmId: 'way/8',
      name: 'Bristol Bay',
      polygon: BAY_2,
      type: 'bay',
      reviewReasons: ['bay-without-parent'],
    },
  ]);
  const c = (await bodyOf(t, 'way/7'))._id;
  const bay2 = (await bodyOf(t, 'way/8'))._id;
  await t.mutation(internal.corpusTaskJobs.measureBay, { waterBodyId: bay2, force: true });
  await drain(t);
  await quiesce(t);
  return { ...w, c, bay2 };
}

const pairTaskOf = (t: T, x: BodyId, y: BodyId) =>
  taskOn(t, x < y ? pairKeyOf(x, y) : pairKeyOf(y, x));
const bayTaskOf = (t: T, id: BodyId) => taskOn(t, taskKeyOf('bay-without-parent', id));

type Decide2 = (t: T, w: World2) => Promise<{ actionId: Id<'moderationActions'> }>;
const notDup =
  (x: keyof World2, y: keyof World2): Decide2 =>
  async (t, w) =>
    w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (await pairTaskOf(t, w[x] as BodyId, w[y] as BodyId))._id,
        verb: 'notDuplicates',
      }),
    );
const keep =
  (keepId: keyof World2, other: keyof World2): Decide2 =>
  async (t, w) => {
    const k = w[keepId] as BodyId;
    const o = w[other] as BodyId;
    return w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (await pairTaskOf(t, k, o))._id,
        verb: k < o ? 'keepA' : 'keepB',
      }),
    );
  };
const makeBayOf =
  (bay: 'bay' | 'bay2'): Decide2 =>
  async (t, w) =>
    w.mod.as.mutation(api.corpusBays.makeBay, {
      taskId: (await bayTaskOf(t, w[bay]))._id,
      parentId: w.lake,
    });
const demoteOf =
  (bay: 'bay' | 'bay2'): Decide2 =>
  async (t, w) =>
    w.mod.as.mutation(api.corpusBays.bayToLandmark, {
      taskId: (await bayTaskOf(t, w[bay]))._id,
      parentId: w.lake,
    });
const notABayOf =
  (bay: 'bay' | 'bay2'): Decide2 =>
  async (t, w) =>
    w.mod.as.mutation(
      api.corpusBays.notABay,
      await drawnNow(t, {
        shown: 'bay',
        taskId: (await bayTaskOf(t, w[bay]))._id,
        bodyClass: 'lakePond',
      }),
    );

/**
 * A census with each body's duplicate lists read as sets. After two interleaved undos a list's order
 * can't be the snapshot's (each undo knows only its own snapshot), and nothing reads it as ordered:
 * the flag writer compares it to skip a no-op write, and at worst writes it once more.
 */
function flagsAsSets(c: Census): Census {
  const bodies = c.get('waterBodies');
  if (bodies === undefined) return c;
  const out = new Map(c);
  out.set(
    'waterBodies',
    new Map(
      [...bodies].map(([id, row]) => {
        const o = JSON.parse(row) as Record<string, unknown>;
        if (Array.isArray(o.duplicateCandidateIds)) (o.duplicateCandidateIds as string[]).sort();
        if (Array.isArray(o.dedupEvidence)) {
          (o.dedupEvidence as { otherId: string }[]).sort((x, y) =>
            x.otherId.localeCompare(y.otherId),
          );
        }
        return [id, JSON.stringify(o)];
      }),
    ),
  );
  return out;
}

/**
 * The partners an unmerge left as a later decision changed them (the B01-5d ruling, fork 1 (B): a
 * partner whose flag changed since the merge is left where it is, counted on the unmerge's row).
 */
async function leftPartners(t: T, mergeActionId: Id<'moderationActions'>): Promise<Set<string>> {
  const unmergeRow = await t.run((ctx) =>
    ctx.db
      .query('moderationActions')
      .withIndex('by_undoes', (q) => q.eq('undoesActionId', mergeActionId))
      .first(),
  );
  const left = (unmergeRow?.metadata as { left?: { rows?: { kind: string; id: string }[] } })?.left;
  return new Set((left?.rows ?? []).filter((r) => r.kind === 'partners').map((r) => r.id));
}

/** Only a left partner's own flag fields may differ (its list lacks the loser, as the ruling has it). */
function onlyLeftFlags(diffs: Diff[], left: Set<string>): Diff[] {
  return diffs.filter((d) => {
    if (d.table !== 'waterBodies' || !left.has(d.id) || d.before === null || d.after === null) {
      return true;
    }
    const b = JSON.parse(d.before) as Record<string, unknown>;
    const a = JSON.parse(d.after) as Record<string, unknown>;
    const moved = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
      (k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]),
    );
    return !moved.every((k) =>
      ['duplicateCandidateIds', 'dedupEvidence', 'dedupStatus'].includes(k),
    );
  });
}

/** Pairs of decisions sharing a body (B in both pairs; the lake under both folds). */
const OVERLAPPING: [string, Decide2, Decide2][] = [
  ['Not duplicates A–B, then B–C', notDup('a', 'b'), notDup('b', 'c')],
  ['Not duplicates B–C, then A–B', notDup('b', 'c'), notDup('a', 'b')],
  ['Keep B over A, then Not duplicates B–C', keep('b', 'a'), notDup('b', 'c')],
  ['Not duplicates B–C, then Keep B over A', notDup('b', 'c'), keep('b', 'a')],
  ['Keep B over C, then Not duplicates A–B', keep('b', 'c'), notDup('a', 'b')],
  ['Make a bay of each orphan in one lake', makeBayOf('bay'), makeBayOf('bay2')],
  ['Demote one orphan, then make a bay of the other', demoteOf('bay'), makeBayOf('bay2')],
  ['Make a bay of one, then demote the other', makeBayOf('bay'), demoteOf('bay2')],
  ['Not a bay, then make a bay of the other', notABayOf('bay'), makeBayOf('bay2')],
];

describe('two overlapping decisions: each undo reverses only its own, in either order', () => {
  test.each(OVERLAPPING)(
    '%s — the earlier undone first, then the later',
    async (_n, first, second) => {
      const t = harness();
      const w = await world2(t);
      const before = await census(t);
      const one = await first(t, w);
      await drain(t);
      await quiesce(t);
      const afterFirst = await census(t);
      const two = await second(t, w);
      await drain(t);
      await quiesce(t);
      const afterBoth = await census(t);
      void afterFirst;
      // The earlier undone while the later stands: whole or refused, never half.
      const r = await undoWholeOrNothing(t, w, one.actionId);
      await drain(t);
      await quiesce(t);
      if (r.refused !== null) {
        expect(describeDiff(diffCensus(afterBoth, await census(t)))).toEqual([]);
        return;
      }
      // The later decision's task is still decided: the earlier's undo didn't reopen it.
      const secondRow = must(await t.run((ctx) => ctx.db.get(two.actionId)));
      const secondTask = (secondRow.metadata as { taskId?: Id<'corpusTasks'> } | undefined)?.taskId;
      if (secondTask !== undefined) {
        expect(must(await get(t, secondTask)).status).toBe('decided');
      }
      // Then the later undone: back to the world before both — but for a partner an unmerge left.
      await undo(w, two.actionId, t);
      const left = new Set([
        ...(await leftPartners(t, one.actionId)),
        ...(await leftPartners(t, two.actionId)),
      ]);
      expect(
        describeDiff(
          onlyLeftFlags(diffCensus(flagsAsSets(before), flagsAsSets(await census(t))), left),
        ),
      ).toEqual([]);
      await expectCountsTally(t);
      await expectNoTwins(t);
    },
  );

  test.each(OVERLAPPING)(
    '%s — the later undone first, then the earlier',
    async (_n, first, second) => {
      const t = harness();
      const w = await world2(t);
      const before = await census(t);
      const one = await first(t, w);
      await drain(t);
      const two = await second(t, w);
      await drain(t);
      await undo(w, two.actionId, t);
      await undo(w, one.actionId, t);
      const left = new Set([
        ...(await leftPartners(t, one.actionId)),
        ...(await leftPartners(t, two.actionId)),
      ]);
      expect(
        describeDiff(
          onlyLeftFlags(diffCensus(flagsAsSets(before), flagsAsSets(await census(t))), left),
        ),
      ).toEqual([]);
      await expectCountsTally(t);
      await expectNoTwins(t);
    },
  );
});

describe('undo after an intervening edit', () => {
  test('Make a bay, the child renamed since: the orphan back, the child left and counted', async () => {
    const t = harness();
    const w = await world(t);
    const taskId = (await bayTask(t, w))._id;
    const { actionId } = await w.mod.as.mutation(api.corpusBays.makeBay, {
      taskId,
      parentId: w.lake,
    });
    const row = must(await t.run((ctx) => ctx.db.get(actionId)));
    const childId = (row.metadata as { fold: { childId: string } }).fold
      .childId as Id<'waterBodySubAreas'>;
    await w.mod.as.mutation(api.subAreas.rename, { subAreaId: childId, name: 'Hebron Harbor' });
    const result = await undoWholeOrNothing(t, w, actionId);
    expect(result.refused).toBeNull();
    expect(must(await get(t, childId))).toMatchObject({ name: 'Hebron Harbor' });
    expect(must(await get(t, childId)).removedAt).toBeUndefined();
    expect(must(await get(t, w.bay)).mergedIntoId).toBeUndefined();
    expect(must(await get(t, taskId)).status).toBe('open');
  });

  test('Keep A, the survivor renamed since: the loser back, the survivor keeps its new name', async () => {
    const t = harness();
    const w = await world(t);
    const taskId = (await pairTask(t, w))._id;
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId,
        verb: 'keepA',
      }),
    );
    await drain(t);
    await w.mod.as.mutation(api.waterBodies.setAliases, {
      waterBodyId: w.a,
      aliases: ['The Mirror'],
    });
    const result = await undoWholeOrNothing(t, w, actionId);
    if (result.refused === null) {
      expect(must(await get(t, w.b)).mergedIntoId).toBeUndefined();
      expect(must(await get(t, taskId)).status).toBe('open');
      expect(must(await get(t, w.a)).moderatorAliases ?? []).toContain('The Mirror');
    }
  });

  test('Keep A, a report filed on the survivor since: it stays on the survivor', async () => {
    const t = harness();
    const w = await world(t);
    const taskId = (await pairTask(t, w))._id;
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId,
        verb: 'keepA',
      }),
    );
    await drain(t);
    const late = await seedReport(t, w.a, w.mod.id, { lat: 44.1052, lng: -71.8952 });
    const result = await undoWholeOrNothing(t, w, actionId);
    expect(result.refused).toBeNull();
    const reports = await t.run(async (ctx) => ({
      late: await ctx.db.get(late),
      a: await ctx.db.get(w.reports.a),
      b: await ctx.db.get(w.reports.b),
    }));
    expect(reports.late?.waterBodyId).toBe(w.a);
    expect(reports.a?.waterBodyId).toBe(w.a);
    expect(reports.b?.waterBodyId).toBe(w.b);
    expect(must(await get(t, taskId)).status).toBe('open');
  });

  test('Make a bay, a report filed on the lake inside the child since: kept, the orphan back', async () => {
    const t = harness();
    const w = await world(t);
    const taskId = (await bayTask(t, w))._id;
    const { actionId } = await w.mod.as.mutation(api.corpusBays.makeBay, {
      taskId,
      parentId: w.lake,
    });
    await drain(t);
    const late = await seedReport(t, w.lake, w.mod.id, { lat: 44.0076, lng: -71.9821 });
    const result = await undoWholeOrNothing(t, w, actionId);
    expect(result.refused).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(late)))?.waterBodyId).toBe(w.lake);
    expect((await t.run((ctx) => ctx.db.get(w.reports.bay)))?.waterBodyId).toBe(w.bay);
    expect(must(await get(t, taskId)).status).toBe('open');
  });

  test('Not duplicates, the partner merged elsewhere since: refused, nothing written', async () => {
    const t = harness();
    const w = await world(t);
    const taskId = (await pairTask(t, w))._id;
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId,
        verb: 'notDuplicates',
      }),
    );
    await drain(t);
    await w.mod.as.mutation(api.waterBodies.merge, { survivorId: w.other, loserId: w.b });
    await drain(t);
    const result = await undoWholeOrNothing(t, w, actionId);
    expect(result.refused).not.toBeNull();
    expect(must(await get(t, taskId)).status).toBe('decided');
  });

  test('Keep A, the survivor merged elsewhere since: refused or whole, never half', async () => {
    const t = harness();
    const w = await world(t);
    const taskId = (await pairTask(t, w))._id;
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId,
        verb: 'keepA',
      }),
    );
    await drain(t);
    await w.mod.as.mutation(api.waterBodies.merge, { survivorId: w.other, loserId: w.a });
    await drain(t);
    const result = await undoWholeOrNothing(t, w, actionId);
    if (result.refused === null) {
      // Whole: the loser back on the map, and its pair either open once or gone with A.
      expect(must(await get(t, w.b)).mergedIntoId).toBeUndefined();
    } else {
      expect(must(await get(t, w.b)).mergedIntoId).toBe(w.a);
      expect(must(await get(t, taskId)).status).toBe('decided');
    }
  });

  test('Keep A, a campaign moving an id off the tombstone since: undone whole; only the move stays', async () => {
    // D331: the survivor's own line, carrying an id only the merged-away half holds, moves that id
    // onto the survivor. The unmerge restores what the merge wrote, and nothing of the import's.
    const t = harness();
    const w = await world(t);
    await t.run((ctx) => ctx.db.patch(w.b, { nhdId: 'N-B' }));
    await quiesce(t);
    const before = await census(t);
    const { actionId } = await w.mod.as.mutation(
      api.corpusDuplicates.decideDuplicate,
      await drawnNow(t, {
        taskId: (await pairTask(t, w))._id,
        verb: 'keepA',
      }),
    );
    await drain(t);
    const a = must(await get(t, w.a));
    const rec = must(RECORDS.find((r) => r.osmId === a.osmId));
    const moved = await t.mutation(internal.waterBodies.importCanonical, {
      bodies: [{ ...record(rec), nhdId: 'N-B' }],
    });
    expect(moved).toMatchObject({ updated: 1, queuedForMerge: 0, followedMerges: 1 });
    await drain(t);
    const result = await undoWholeOrNothing(t, w, actionId);
    expect(result.refused).toBeNull();
    await quiesce(t);
    expect(must(await get(t, w.b)).mergedIntoId).toBeUndefined();
    // The id stays where the campaign put it: on one row, the survivor's.
    expect(must(await get(t, w.a)).nhdId).toBe('N-B');
    expect(must(await get(t, w.b)).nhdId).toBeUndefined();
    // Everything else is as it was before the merge — the search text (which carries catalog ids)
    // following the id is the move's, not the unmerge's.
    const after = await census(t);
    expect(describeDiff(diffCensus(searchTextless(before), searchTextless(after)))).toEqual([
      `waterBodies ~${w.a}: nhdId: undefined → "N-B"`,
      `waterBodies ~${w.b}: nhdId: "N-B" → undefined`,
    ]);
    const library = await t.run((ctx) => ctx.db.query('bodyLibraryRows').collect());
    expect(library.filter((r) => r.searchText.includes('N-B')).map((r) => r.waterBodyId)).toEqual(
      library.filter((r) => r.waterBodyId === w.a).map((r) => r.waterBodyId),
    );
    await expectCountsTally(t);
    await expectNoTwins(t);
  });

  test.each(VERBS)(
    '%s, the same records re-loaded since: undone whole, or refused clean',
    async (name, decide) => {
      const t = harness();
      const w = await world(t);
      const { actionId } = await decide(t, w);
      await drain(t);
      await load(t);
      await drain(t);
      const result = await undoWholeOrNothing(t, w, actionId);
      // A re-load with nothing changed must not stand in the undo's way.
      expect(result.refused, name).toBeNull();
    },
  );

  test('a re-load with nothing changed writes no task, flag or audit row', async () => {
    const t = harness();
    await world(t);
    const before = await census(t);
    await load(t);
    await drain(t);
    const after = await census(t);
    // The audit trail too: a re-load is no one's decision.
    const audit = (c: Census) => c.get('moderationActions')?.size ?? 0;
    expect(audit(after)).toBe(audit(before));
    const moved = describeDiff(diffCensus(before, after)).filter(
      (d) =>
        d.startsWith('corpusTasks') ||
        d.startsWith('corpusTaskCounts') ||
        (d.startsWith('waterBodies') &&
          /dedup|duplicate|reviewReason|reviewSettled|bayHolders/.test(d)),
    );
    expect(moved).toEqual([]);
  });
});

// ── Place names (B01-7c's independent review) ──────────────────────────────────────────────────────

/**
 * Place names' four verbs on a world loaded as a campaign leaves it: each done and undone leaves every
 * table as it found it — the row (its lake, setter, spellings and search text), `open:placeNames`,
 * both lakes' library rows and every derived table — with only the audit trail added. A reopen's undo
 * dismisses the name again as a decision of the undoer's, now (the Inbox's rule for an undone reopen:
 * the decision taken again), so its census leaves out the decider and the time, and checks them.
 */
describe('Place names: each verb, undone, leaves every table as it found it', () => {
  async function placeWorld(t: T) {
    const w = await world(t);
    await t.mutation(internal.corpusPlaceNames.importBatch, {
      names: [
        {
          name: 'Gull Ledge',
          aliases: ['Gull Ledges'],
          messages: 4,
          skatedMessages: 1,
          states: ['VT'],
          waterBodyId: w.lake,
        },
      ],
      dryRun: false,
    });
    await drain(t);
    // The load queues the lake's library refresh (a new open ask): settled before any census.
    await quiesce(t);
    const row = must(await t.run((ctx) => ctx.db.query('corpusPlaceNames').first()));
    return { ...w, name: row._id };
  }

  const VERBS = {
    'Set lake': (w: Awaited<ReturnType<typeof placeWorld>>) =>
      w.mod.as.mutation(api.corpusPlaceNames.setLake, { id: w.name, waterBodyId: w.other }),
    Dismiss: (w: Awaited<ReturnType<typeof placeWorld>>) =>
      w.mod.as.mutation(api.corpusPlaceNames.dismiss, {
        id: w.name,
        reason: 'too_vague',
        note: 'which ledge',
      }),
    'Set spellings': (w: Awaited<ReturnType<typeof placeWorld>>) =>
      w.mod.as.mutation(api.corpusPlaceNames.setSpellings, {
        id: w.name,
        name: 'Gull Ledge',
        aliases: ['Gulls Ledge', 'Gull Rock'],
      }),
  } as const;

  test.each(Object.keys(VERBS) as (keyof typeof VERBS)[])('%s', async (verb) => {
    const t = harness();
    const w = await placeWorld(t);
    const before = await census(t);
    const { actionId } = await VERBS[verb](w);
    await drain(t);
    expect(diffCensus(before, await census(t)).length).toBeGreaterThan(0);
    await w.mod.as.mutation(api.undo.run, { actionId });
    await drain(t);
    await quiesce(t);
    expect(describeDiff(diffCensus(before, await census(t)))).toEqual([]);
  });

  test('Reopen: dismissed again, by the undoer, with the reason and note it lifted', async () => {
    const t = harness();
    const w = await placeWorld(t);
    await VERBS.Dismiss(w);
    await drain(t);
    await quiesce(t);
    const before = await census(t);
    const other = await person(t, 'user_other');
    const { actionId } = await other.as.mutation(api.corpusPlaceNames.reopen, { id: w.name });
    await drain(t);
    await w.mod.as.mutation(api.undo.run, { actionId });
    await drain(t);
    await quiesce(t);
    const moved = describeDiff(diffCensus(before, await census(t)));
    // The undoer's profile is new (`user_other`'s), and the dismissal is the undoer's decision now.
    expect(
      moved.filter((d) => !d.startsWith('profiles +') && !d.startsWith('peopleRows +')),
    ).toEqual([expect.stringMatching(/^corpusPlaceNames ~.*: decidedAt: \d+ → \d+$/)]);
    expect(await t.run((ctx) => ctx.db.get(w.name))).toMatchObject({
      status: 'dismissed',
      dismissReason: 'too_vague',
      dismissNote: 'which ledge',
      decidedByUserId: w.mod.id,
    });
  });
});
