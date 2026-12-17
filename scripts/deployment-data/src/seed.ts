/**
 * **The seed** (B07 §3.3): a snapshot ZIP of dev in, the seed ZIP out, by the rulings' row rules and
 * transforms; every staff id re-pointed to the founder's (§2.4); the group archive carried once
 * (§2.5). Every table the snapshot lists stays listed with its number, so production's table numbers
 * are dev's; a table that doesn't cross is written empty.
 *
 * Two reads of the snapshot: the first learns what the rules need (profiles, the groups, whether dev
 * was quiet, the drawn bodies and their bays, every row the write drops that an audit row can be
 * about, the audit rows, and the library's counts the dropped bodies added), the second writes. Each row is parsed
 * once to read it and written back as read unless something in it changes (`json.ts`).
 *
 * **Nothing that crosses names a row that didn't** (the ruling of 2026-12-17): beyond the cascade, a
 * reference to a dropped row is treated as the rulings say (`references.ts`), the same at the seed and
 * on every refresh: the row goes, its list loses the entry, or the field goes. The first read learns
 * every drop such a treatment, or a count, depends on.
 *
 * It stops, naming tables, fields and counts — never a row — on: a layout it doesn't know; a table
 * the schema doesn't hold, or a schema table the snapshot lacks; a table number the target uses for
 * another table; dev not quiet (§3.2: every condition, each with its count, in one stop); a chunked
 * audit snapshot it can't read whole; a profile id in a crossing row that is neither the founder's
 * nor one to re-point (with that id, the only id it ever prints); and a reference, after the filter,
 * to a row that didn't cross (one the rulings give no treatment). The census (`census.ts`) runs the
 * same pass without an output and reports instead of stopping.
 *
 * **What an audit row may be about.** An audit row crosses only while its target does: every row a
 * row rule, a cascade or a transform drops in a table an audit row can target
 * (`AUDIT_TARGET_TABLES`) is found in the first read, by the same functions the write applies, and its
 * audit rows (with their snapshots and body links) stay too.
 */

import { removedCountDeltas } from '@skating/convex/libraryCounts';
import schema from '@skating/convex/schema';
import {
  AUDIT_TARGET_TABLES,
  MAY_DANGLE,
  ON_A_DROPPED_ROW,
  RULE_CONSTANTS,
  rulingOf,
  SEED_TABLES,
  type TableRuling,
} from '@skating/convex/tableRulings';
import { TASK_COUNTED_TABLES, taskCountKeysOf } from '@skating/convex/taskCounts';
import { fieldPaths, type ValidatorJson } from '@skating/convex/validatorPaths';
import { tableNumberOf } from './ids';
import { ID_IN_TEXT } from './idsInText';
import {
  mapEveryString,
  mapStringsAt,
  parseLossless,
  parseRow,
  type Row,
  stringifyRow,
  valuesAt,
} from './json';
import { adjustedCount, adjustedTaskCount, countText } from './libraryCountRows';
import {
  cleanRow,
  type Dropped,
  dependsOn,
  hitsOf,
  readOrder,
  referencesOf,
  tally,
} from './references';
import {
  auditRowCarries,
  cascades,
  isPersonsDrawing,
  ROW_RULES,
  type SeedContext,
  TRANSFORMS,
} from './rules';
import {
  entryText,
  openSnapshot,
  rowsOf,
  type Snapshot,
  TABLES_ENTRY,
  UNIFORM_SCHEMA,
} from './snapshot';
import { Stop } from './stop';
import { checkNumbers, type TableNumbers } from './tableNumbers';
import type { ZipWriter } from './zip';

export interface SeedOptions {
  /** The founder's dev profile id: the one profile that carries. */
  founder: string;
  /** Other staff profile ids whose carried rows re-point to the founder's. */
  repoint: readonly string[];
  /** Production's Clerk subject for the founder, if known; else his row is re-pointed by hand. */
  founderClerkUserId?: string;
  /**
   * Accept that drawings by an admin or moderator who isn't carried stay on dev. Without it, the seed
   * stops on any (the census reports them).
   */
  leaveStaffDrawings?: boolean;
  /**
   * Leave on dev each audit action whose chunked snapshot is missing a part, with its snapshots and
   * links, counted. Without it, the seed stops on any (the census reports them).
   */
  leaveIncompleteAudit?: boolean;
  /**
   * Treat each reference the rulings treat on a refresh only (`at: 'refresh'`) as a refresh does:
   * drop the row, or take the entry out of its list, counted. Without it the seed stops on any, each
   * named with what to settle on dev.
   */
  cleanReferences?: boolean;
  /** The target's table numbers (production's, empty before its first deploy). */
  target: TableNumbers;
}

/** Per table: what came in, what went out, and why the difference. */
export interface TableCount {
  ruling: TableRuling['ruling'];
  rowsIn: number;
  rowsOut: number;
  /** Left out by the table's row rule. */
  byRule: number;
  /** Left out because they name a dropped body or bay, or name a dropped row where it takes them. */
  cascaded: number;
  /** Left out by a transform (the summary-backfill run). */
  byTransform: number;
  /** Changed by a transform. */
  transformed: number;
  /** Profile ids re-pointed to the founder's. */
  repointed: number;
}

export interface SeedReport {
  tables: Map<string, TableCount>;
  /** Profile ids that are neither the founder's nor to re-point: id → `table.field` → count. */
  unknownProfiles: Map<string, Map<string, number>>;
  /** Each unknown id's role on dev (`seed` for an Inbox-seed profile, `absent` for no row). */
  unknownRoles: Map<string, string>;
  /** References to a row that didn't cross: `table.field → target` → count. */
  dangling: Map<string, number>;
  /** Every profile id in crossing rows: id → `table.field` → count (the census groups by these). */
  byProfile: Map<string, Map<string, number>>;
  /** Profile references by field: `table.field` → founder / re-pointed / unknown counts. */
  profileRefs: Map<string, { founder: number; repointed: number; unknown: number }>;
  /** Dev not quiet (§3.2): each condition the snapshot shows, with its count. */
  notQuiet: Map<string, number>;
  /** Count rows of the Bodies library moved or dropped to take the dropped bodies' rows out. */
  libraryCountsAdjusted: number;
  /** Count rows of the Corpus queue moved to take the dropped tasks and place names out. */
  taskCountsAdjusted: number;
  /** Rows dropped for a reference to a dropped row, by `table.field` (`references.ts`). */
  referenceDrops: Map<string, number>;
  /** Entries taken out of lists for naming a dropped row, by `table.field`. */
  referenceCleans: Map<string, number>;
  droppedBodies: number;
  droppedBays: number;
  seedProfiles: number;
  /** The drawings left on dev, by their drawer's role there (`seed`, `absent` for no row). */
  droppedByRole: Map<string, number>;
  /** Of those, the drawings by an admin or moderator who isn't carried, and how many people. */
  staffDrawings: { drawings: number; people: number };
  /** Whether those were accepted as lost (`leaveStaffDrawings`). */
  staffDrawingsLeft: boolean;
  /** Chunked audit snapshots: missing a part, left on dev for it, and ids re-pointed across parts. */
  chunked: { incomplete: number; leftOnDev: number; splitRepointed: number };
}

const tables = schema.tables as unknown as Record<string, { validator: { json: ValidatorJson } }>;

interface TablePlan {
  ruling: TableRuling;
  profileFields: readonly string[];
  anyFields: readonly string[];
  /**
   * Id fields whose target crosses at the seed (profiles excepted, and the edges the rulings allow to
   * dangle): checked after the filter.
   */
  edges: { path: string; target: string }[];
}

function planFor(table: string, ruling: TableRuling): TablePlan {
  const edges: TablePlan['edges'] = [];
  for (const p of fieldPaths(tables[table]?.validator.json ?? { type: 'missing' })) {
    // An edge excused on dev alone (`at: 'refresh'`) is still checked here: at the seed its target
    // crosses, so a dangling one is a fault.
    const allowed = MAY_DANGLE[`${table}.${p.path}`]?.at === 'both';
    if (p.kind === 'id' && p.table !== 'profiles' && SEED_TABLES.has(p.table) && !allowed) {
      edges.push({ path: p.path, target: p.table });
    }
  }
  return {
    ruling,
    profileFields: ruling.profileFields ?? [],
    anyFields: ruling.anyFields ?? [],
    edges,
  };
}

/**
 * The conditions of §3.2's quiesce the snapshot can show, by what the operator would check on dev,
 * each with how to settle it. Each is a half-finished state that would cross and never finish: what
 * finishes it on dev is a scheduled job or a chain, and neither carries.
 */
const QUIET = {
  pendingGroupMail: [
    'groupMail rows pending',
    'wait for their scheduled fetches to finish on dev (a fetch is a scheduled job, which never carries)',
  ],
  unmergeLocks: [
    'water bodies locked by an unmerge (unmergeActionId set)',
    'let the unmerge finish on dev; it clears both bodies when it is done',
  ],
  runningImports: [
    'importRuns rows running',
    'let each run finish, or stop it from its Machinery page; start no campaign before the snapshot',
  ],
  openAttempts: [
    'imageryAttempts still cutting',
    'pause imagery and wait for each cut to settle on Machinery › Imagery',
  ],
  emailQueues: [
    'imagery seasons with mail queued (emailQueue not empty)',
    'wait for the season watch to send it (one a day): the table crosses, so mail queued at the snapshot would go out again from production after dev sent it',
  ],
  libraryQueue: [
    'bodyLibraryQueue rows (not drained)',
    'let the Bodies library drain its queue on dev',
  ],
  geoMarkQueue: [
    'bodyGeoMarkQueue rows (not drained)',
    'let the geometry marks drain on dev; a queue row is also the mark chain’s lease',
  ],
  openJobRuns: [
    'corpusTaskJobRuns rows mid-phase (done false)',
    'let each Corpus job finish its phase on dev (Machinery shows each)',
  ],
} as const satisfies Record<string, readonly [string, string]>;

/** How to settle a condition the census or the seed found, by its label. */
export function settleQuiet(label: string): string {
  return Object.values(QUIET).find(([l]) => l === label)?.[1] ?? '';
}

/**
 * Whether the write would drop this row: its row rule, a cascade, a reference to a dropped row that
 * takes it (`references.ts`), or a transform that drops it.
 */
export function dropsAtSeed(
  table: string,
  ruling: TableRuling,
  line: string,
  row: Row,
  ctx: SeedContext,
  dropped: Dropped,
): boolean {
  if (ruling.rows && !ROW_RULES[ruling.rows.name](row, ctx)) return true;
  if (cascades(table, row, ctx)) return true;
  if (hitsOf(table, row, dropped, 'seed', ctx.cleanReferences === true).drop !== null) return true;
  if (ruling.transform) {
    return TRANSFORMS[ruling.transform.name](parseLossless(line, table), ctx) === 'dropped';
  }
  return false;
}

/** The re-point ids as given, refusing one given twice or one that isn't another staff profile. */
function checkRepoint(
  repoint: readonly string[],
  founder: string,
  role: ReadonlyMap<string, string>,
  seedProfiles: ReadonlySet<string>,
): Set<string> {
  // Named by its place in the argument, never by id: a mistyped id may be a skater's. The census
  // numbers them the same way.
  for (const [i, id] of repoint.entries()) {
    const first = repoint.indexOf(id);
    if (first !== i) throw new Stop(`re-point ${i + 1} (as given) repeats re-point ${first + 1}`);
    const r = role.get(id);
    if (id === founder || seedProfiles.has(id) || (r !== 'admin' && r !== 'moderator')) {
      throw new Stop(`re-point ${i + 1} (as given) isn’t another staff profile in the snapshot`);
    }
  }
  return new Set(repoint);
}

/** The first read: the context the row rules need. Stops on a founder or re-point it can't vouch for. */
export async function readContext(
  snapshot: Snapshot,
  options: Pick<SeedOptions, 'founder' | 'repoint' | 'founderClerkUserId' | 'cleanReferences'>,
): Promise<{
  ctx: SeedContext;
  notQuiet: Map<string, number>;
  roles: ReadonlyMap<string, string>;
  /** The drawings left on dev, by their drawer's role, and the uncarried staff among the drawers. */
  droppedByRole: Map<string, number>;
  staffDrawers: Map<string, number>;
  libraryDeltas: Map<string, number>;
  /** Every row the write drops in a table another row's drop or count depends on, by table. */
  dropped: Dropped;
  /** What the dropped tasks and place names took out of each Corpus queue count. */
  taskDeltas: Map<string, number>;
}> {
  const role = new Map<string, string>();
  const seedProfiles = new Set<string>();
  for await (const line of rowsOf(snapshot, 'profiles')) {
    const p = parseRow(line, 'profiles');
    role.set(p._id as string, p.role as string);
    if (String(p.clerkUserId).startsWith(RULE_CONSTANTS.seedClerkPrefix))
      seedProfiles.add(p._id as string);
  }
  if (role.get(options.founder) !== 'admin' || seedProfiles.has(options.founder)) {
    throw new Stop('the founder’s profile isn’t an admin profile in the snapshot');
  }
  const repoint = checkRepoint(options.repoint, options.founder, role, seedProfiles);
  const carriedStaff = new Set([options.founder, ...repoint]);

  const notQuiet = new Map<string, number>();
  const notice = (what: keyof typeof QUIET, n = 1) =>
    notQuiet.set(QUIET[what][0], (notQuiet.get(QUIET[what][0]) ?? 0) + n);

  const carriedGroups = new Set<string>();
  for await (const line of rowsOf(snapshot, 'skatingGroups')) {
    const g = parseRow(line, 'skatingGroups');
    if (g.test === false) carriedGroups.add(g._id as string);
  }
  for await (const line of rowsOf(snapshot, 'groupMail')) {
    if (parseRow(line, 'groupMail').status === 'pending') notice('pendingGroupMail');
  }
  for await (const line of rowsOf(snapshot, 'importRuns')) {
    if (parseRow(line, 'importRuns').status === 'running') notice('runningImports');
  }
  for await (const line of rowsOf(snapshot, 'imageryAttempts')) {
    if (parseRow(line, 'imageryAttempts').verdict === 'cutting') notice('openAttempts');
  }
  for await (const line of rowsOf(snapshot, 'imageryIngestSeasons')) {
    const queue = parseRow(line, 'imageryIngestSeasons').emailQueue;
    if (Array.isArray(queue) && queue.length > 0) notice('emailQueues');
  }
  for await (const _ of rowsOf(snapshot, 'bodyLibraryQueue')) notice('libraryQueue');
  for await (const _ of rowsOf(snapshot, 'bodyGeoMarkQueue')) notice('geoMarkQueue');
  for await (const line of rowsOf(snapshot, 'corpusTaskJobRuns')) {
    if (parseRow(line, 'corpusTaskJobRuns').done === false) notice('openJobRuns');
  }

  const droppedBodies = new Set<string>();
  const droppedByRole = new Map<string, number>();
  const staffDrawers = new Map<string, number>();
  for await (const line of rowsOf(snapshot, 'waterBodies')) {
    const b = parseRow(line, 'waterBodies');
    if (isPersonsDrawing(b, carriedStaff)) {
      droppedBodies.add(b._id as string);
      const by = b.createdByUserId as string;
      const said = seedProfiles.has(by) ? 'seed' : (role.get(by) ?? 'absent');
      droppedByRole.set(said, (droppedByRole.get(said) ?? 0) + 1);
      if (said === 'admin' || said === 'moderator') {
        staffDrawers.set(by, (staffDrawers.get(by) ?? 0) + 1);
      }
    }
    if (b.unmergeActionId !== undefined) notice('unmergeLocks');
  }
  // A body merged into one that stays behind stays too, when references are treated as a refresh
  // treats them: to a fixed point, so a chain of merges goes whole.
  const bodiesBehind = new Map([['waterBodies', droppedBodies]]);
  for (let grew = options.cleanReferences === true; grew; ) {
    grew = false;
    for await (const line of rowsOf(snapshot, 'waterBodies')) {
      const b = parseRow(line, 'waterBodies');
      if (droppedBodies.has(b._id as string)) continue;
      if (hitsOf('waterBodies', b, bodiesBehind, 'seed', true).drop !== null) {
        droppedBodies.add(b._id as string);
        grew = true;
      }
    }
  }
  const droppedBays = new Set<string>();
  if (droppedBodies.size > 0) {
    for await (const line of rowsOf(snapshot, 'waterBodySubAreas')) {
      const bay = parseRow(line, 'waterBodySubAreas');
      if (droppedBodies.has(bay.waterBodyId as string)) droppedBays.add(bay._id as string);
    }
  }

  const ctx: SeedContext = {
    founder: options.founder,
    repoint,
    carriedStaff,
    seedProfiles,
    keptActions: new Set(),
    mergeActions: new Set(),
    snapshotsLeftOnDev: new Set(),
    droppedBodies,
    droppedBays,
    carriedGroups,
    ...(options.founderClerkUserId !== undefined
      ? { founderClerkUserId: options.founderClerkUserId }
      : {}),
    ...(options.cleanReferences === true ? { cleanReferences: true } : {}),
  };

  // Every row the write drops in a table that another row's fate or a count depends on, by the
  // write's own functions, each table after those its own drops depend on.
  const dropped = new Map<string, Set<string>>([
    ['waterBodies', droppedBodies],
    ['waterBodySubAreas', droppedBays],
  ]);
  const needed = new Set<string>();
  for (const t of SEED_TABLES) for (const d of dependsOn(t, 'seed')) needed.add(d);
  const libraryRows = new Map<string, Row[]>();
  const taskDeltas = new Map<string, number>();
  const counted = new Set<string>(TASK_COUNTED_TABLES);
  for (const table of readOrder([...needed].sort(), 'seed')) {
    if (dropped.has(table)) continue;
    const ruling = rulingOf(table) as TableRuling;
    const ids = new Set<string>();
    dropped.set(table, ids);
    // A table naming its own rows is read again until a pass drops nothing new.
    const ownRows = referencesOf(table, 'seed').some((r) => r.target === table);
    for (let grew = true; grew; ) {
      grew = false;
      for await (const line of rowsOf(snapshot, table)) {
        const r = parseRow(line, table);
        if (ids.has(r._id as string) || !dropsAtSeed(table, ruling, line, r, ctx, dropped))
          continue;
        ids.add(r._id as string);
        grew = ownRows;
        if (table === 'bodyLibraryRows') {
          const body = r.waterBodyId as string;
          libraryRows.set(body, [...(libraryRows.get(body) ?? []), r]);
        }
        if (counted.has(table)) {
          const keys = taskCountKeysOf(table as (typeof TASK_COUNTED_TABLES)[number], r as never);
          for (const key of keys) taskDeltas.set(key, (taskDeltas.get(key) ?? 0) - 1);
        }
      }
    }
  }

  // Every row the write would drop in a table an audit row can be about, by the write's own rules:
  // its audit rows stay with it. Derived from the rulings, so a new row rule can't be missed.
  const droppedTargets = new Set<string>();
  const auditTables = new Set<string>(
    Object.values(AUDIT_TARGET_TABLES).filter((t): t is NonNullable<typeof t> => t !== null),
  );
  for (const table of auditTables) {
    const known = dropped.get(table);
    if (known) {
      for (const id of known) droppedTargets.add(id);
      continue;
    }
    const ruling = rulingOf(table) as TableRuling;
    for await (const line of rowsOf(snapshot, table)) {
      const r = parseRow(line, table);
      if (dropsAtSeed(table, ruling, line, r, ctx, dropped)) droppedTargets.add(r._id as string);
    }
  }

  // An audit row whose metadata or snapshot names a dropped row stays too: a snapshot is a copy of
  // what it was about (a name, an outline), and the row it names isn't there to read it against.
  const allGone = new Set([...droppedTargets, ...[...dropped.values()].flatMap((d) => [...d])]);
  const goneAnywhere = (value: unknown) => {
    const chunk = chunkOf(value);
    const ids =
      chunk === null
        ? stringsIn(value)
        : [...chunk.chunk.matchAll(ID_IN_TEXT)].map((m) => m[1] as string);
    return ids.some((id) => allGone.has(id));
  };
  const keptActions = ctx.keptActions as Set<string>;
  const mergeActions = ctx.mergeActions as Set<string>;
  for await (const line of rowsOf(snapshot, 'moderationActions')) {
    const a = parseRow(line, 'moderationActions');
    if (!auditRowCarries(a, { seedProfiles, carriedGroups })) continue;
    if (droppedTargets.has(a.targetId as string) || goneAnywhere(a.metadata)) continue;
    keptActions.add(a._id as string);
    if (a.action === RULE_CONSTANTS.mergeAction) mergeActions.add(a._id as string);
  }
  for await (const line of rowsOf(snapshot, 'auditSnapshots')) {
    const snap = parseRow(line, 'auditSnapshots');
    const action = snap.actionId as string;
    if (keptActions.has(action) && goneAnywhere(snap.payload)) {
      keptActions.delete(action);
      mergeActions.delete(action);
    }
  }

  // The dropped bodies' library rows come out of the library's counts as they cross.
  const libraryDeltas = removedCountDeltas([...libraryRows.values()] as unknown as Parameters<
    typeof removedCountDeltas
  >[0]);

  return {
    ctx,
    notQuiet,
    roles: new Map([...role].map(([id, r]) => [id, seedProfiles.has(id) ? 'seed' : r])),
    droppedByRole,
    staffDrawers,
    libraryDeltas,
    dropped,
    taskDeltas,
  };
}

/** One part of a chunked snapshot, as the seed writes it: its text, and the ids that start in it. */
export interface ChunkPlan {
  text: string;
  ids: string[];
}

/** What the read of the chunked snapshots found. */
export interface ChunkFindings {
  /** Part rows to rewrite, by id. */
  parts: Map<string, ChunkPlan>;
  /** Snapshots missing a part, of actions that would otherwise cross. */
  incomplete: number;
  /** Of those, the snapshots left on dev under `leaveIncompleteAudit`: their actions still cross. */
  leftOnDev: number;
  /** Profile ids cut across two parts and re-pointed whole. */
  splitRepointed: number;
}

/**
 * A chunked audit snapshot (`lib/audit.ts`: a long payload cut into `{ chunk, of }` parts of a fixed
 * length) is read whole for its profile ids. Each is re-pointed in the joined text and the text is
 * cut again where it was cut, which is lossless: a re-point swaps a profile id for the founder's, and
 * every id of one table has one length. So an id cut across two parts is re-pointed like any other,
 * and the founder's needs nothing. A snapshot missing a part can't be read whole: it is a finding,
 * unless `leaveIncomplete` leaves its parts on dev, counted. Its action and links still cross, as a
 * merge's do without their change set, so no decision naming the action is cut from it; the snapshot
 * already fails to read on dev (`readSnapshot` throws on a missing part), and reads as none instead.
 */
export async function planChunkedSnapshots(
  snapshot: Snapshot,
  ctx: Pick<
    SeedContext,
    'keptActions' | 'mergeActions' | 'snapshotsLeftOnDev' | 'founder' | 'repoint'
  >,
  profilesNumber: number,
  leaveIncomplete: boolean,
): Promise<ChunkFindings> {
  const found = new Map<string, Map<number, { id: string; chunk: string; of: number }>>();
  for await (const line of rowsOf(snapshot, 'auditSnapshots')) {
    const r = parseRow(line, 'auditSnapshots');
    const action = r.actionId as string;
    if (!ctx.keptActions.has(action) || ctx.mergeActions.has(action)) continue;
    const payload = chunkOf(r.payload);
    if (payload === null) continue;
    const mine = found.get(action) ?? new Map();
    mine.set(Number(r.part), {
      id: r._id as string,
      chunk: payload.chunk,
      of: Number((r.payload as Row).of),
    });
    found.set(action, mine);
  }
  const out: ChunkFindings = { parts: new Map(), incomplete: 0, leftOnDev: 0, splitRepointed: 0 };
  for (const [action, mine] of found) {
    const of = [...mine.values()][0]?.of ?? 0;
    const ordered = Array.from({ length: of }, (_, i) => mine.get(i));
    if (of < 1 || mine.size !== of || ordered.some((p) => p === undefined || p.of !== of)) {
      out.incomplete++;
      if (leaveIncomplete) {
        (ctx.snapshotsLeftOnDev as Set<string>).add(action);
        out.leftOnDev++;
      }
      continue;
    }
    const parts = ordered as { id: string; chunk: string }[];
    const ends: number[] = [];
    let at = 0;
    for (const p of parts) {
      at += p.chunk.length;
      ends.push(at);
    }
    const text = parts.map((p) => p.chunk).join('');
    const ids = parts.map(() => [] as string[]);
    const rewritten = text.replace(ID_IN_TEXT, (whole, id: string, start: number) => {
      if (tableNumberOf(id) !== profilesNumber) return whole;
      const part = ends.findIndex((e) => e > start);
      ids[part]?.push(id);
      const to = ctx.repoint.has(id) ? ctx.founder : id;
      if (to === id) return whole;
      if (to.length !== id.length) throw new Error('profile ids of one table differ in length');
      if (ends.some((e) => e > start && e < start + whole.length)) out.splitRepointed++;
      return `"${to}"`;
    });
    let from = 0;
    parts.forEach((p, i) => {
      const to = ends[i] as number;
      out.parts.set(p.id, { text: rewritten.slice(from, to), ids: ids[i] as string[] });
      from = to;
    });
  }
  return out;
}

/** Checks the snapshot's tables against the schema: no orphan, none missing. */
export function checkTablesAgainstSchema(snapshot: Snapshot): void {
  const listed = new Set(snapshot.tables.map((t) => t.name));
  const orphans = [...listed].filter((t) => rulingOf(t) === undefined);
  if (orphans.length > 0) {
    throw new Stop(
      `the snapshot holds tables the schema doesn't: ${orphans.join(', ')}. Your checkout may be older than dev: pull main first. If main lacks them too, they are dev's orphans: delete them on dev (§3.2), then take the snapshot again`,
    );
  }
  const missing = Object.keys(tables).filter((t) => !listed.has(t));
  if (missing.length > 0) {
    throw new Stop(
      `the snapshot lacks schema tables: ${missing.join(', ')}. Your checkout may be newer than dev: check out the commit dev runs. A dev deploy is announced before it happens, never made to fix this`,
    );
  }
}

/**
 * The re-point of one row (§2.4): each profile id in a declared field or inside an `any` field
 * becomes the founder's if it is one to re-point; the founder's stays; any other is reported.
 * Returns whether anything would change. With `apply`, changes the row in place.
 */
export function repointRow(
  row: Row,
  plan: Pick<TablePlan, 'profileFields' | 'anyFields'>,
  table: string,
  profilesNumber: number,
  ctx: Pick<SeedContext, 'founder' | 'repoint'>,
  seen: (field: string, id: string, kind: 'founder' | 'repointed' | 'unknown') => void,
  apply: boolean,
  chunks: ReadonlyMap<string, ChunkPlan> = new Map(),
): boolean {
  let changes = false;
  const visit = (field: string) => (value: string) => {
    if (tableNumberOf(value) !== profilesNumber) return value;
    if (value === ctx.founder) {
      seen(field, value, 'founder');
      return value;
    }
    if (ctx.repoint.has(value)) {
      seen(field, value, 'repointed');
      changes = true;
      return ctx.founder;
    }
    seen(field, value, 'unknown');
    return value;
  };
  for (const path of plan.profileFields) {
    const field = `${table}.${path}`;
    if (apply) mapStringsAt(row, path, visit(field));
    else for (const v of valuesAt(row, path)) if (typeof v === 'string') visit(field)(v);
  }
  for (const path of plan.anyFields) {
    if (!Object.hasOwn(row, path)) continue;
    const field = `${table}.${path}`;
    const chunk = chunkOf(row[path]);
    if (chunk !== null) {
      // A part of a chunked snapshot: its ids were found in the whole snapshot, each counted in the
      // part it starts in, and its text re-pointed there (`planChunkedSnapshots`). A part with no
      // plan belongs to an action that doesn't cross.
      const planned = chunks.get(row._id as string);
      if (planned) {
        for (const id of planned.ids) visit(field)(id);
        // A part can change with no id starting in it: the tail of one cut across from the last part.
        if (planned.text !== chunk.chunk) {
          changes = true;
          if (apply) (row[path] as Row).chunk = planned.text;
        }
        continue;
      }
      const text = chunk.chunk.replace(ID_IN_TEXT, (whole, id: string) => {
        const to = visit(field)(id);
        return to === id ? whole : `"${to}"`;
      });
      if (apply && text !== chunk.chunk) (row[path] as Row).chunk = text;
      continue;
    }
    const mapped = mapEveryString(row[path], visit(field));
    if (apply) row[path] = mapped;
  }
  return changes;
}

/** An audit snapshot's part, `{ chunk, of }`, or null for any other value. */
/** Every string in a value, keys included. */
function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (value !== null && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      stringsIn(v, out);
    }
  }
  return out;
}

function chunkOf(value: unknown): { chunk: string } | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as { chunk?: unknown; of?: unknown };
  return typeof v.chunk === 'string' && v.of !== undefined ? (v as { chunk: string }) : null;
}

/**
 * Why a crossing row can name an audit row that stays on dev, and how to settle it: the audit row is
 * about a row that doesn't cross (a skater's drawing, an Inbox-seed row) or copies one in its
 * metadata or snapshot, so it stays with that row, and the decision naming it can't cross whole.
 */
export const AUDIT_DANGLING =
  'a field naming moderationActions names an audit row that stays on dev, because it is about a row that does not cross or copies one in its snapshot. Only that reference is the problem: the row holding it is otherwise fine to cross. Settle it on dev before the snapshot: clear the Inbox seed if the action was the seed’s (§3.2), or carry the drawing it is about (--repoint its drawer). Else undo that decision on dev, which puts back what it changed, and make it again once nothing it copies stays behind: production then holds the new decision alone, dated when it was made again and by whoever made it, while the original and its undo stay on dev.';

/** What the seed's run gives a field naming a row that didn't cross, as the stop says it. */
export const UNRULED_DANGLING =
  'the rulings give it no treatment: nothing on dev settles it, and a ruling is owed (tell the thread)';

/**
 * The stop's lines for fields naming rows that didn't cross: each field (`table.path → target`) with
 * its count and what to do. A field the rulings treat on a refresh only says what to settle on dev,
 * and that `--clean-references` treats it as a refresh does.
 */
export function danglingMessage(dangling: ReadonlyMap<string, number>): string[] {
  const lines = [...dangling].sort().map(([k, n]) => `${k}: ${n}: ${danglingAdvice(k)}`);
  const parts = [
    `${dangling.size} field(s) reference rows that didn't cross:\n  ${lines.join('\n  ')}`,
  ];
  if ([...dangling.keys()].some((k) => k.endsWith('→ moderationActions'))) {
    parts.push(AUDIT_DANGLING);
  }
  return parts;
}

/** What to do about one dangling field (`table.path → target`), as the census and the seed say it. */
export function danglingAdvice(key: string): string {
  const on = ON_A_DROPPED_ROW[key.split(' → ')[0] as string];
  if (on?.onDev !== undefined) {
    return `${on.onDev}; or pass --clean-references to census and seed, which ${
      on.treat === 'drop' ? 'leaves the row on dev too' : 'takes the entry out of its list'
    }, counted, as a refresh does`;
  }
  return key.endsWith('→ moderationActions') ? 'see below' : UNRULED_DANGLING;
}

/** Whether the census or the seed found drawings by uncarried staff and they weren't accepted as lost. */
export function staffDrawingsAtStake(report: SeedReport): boolean {
  return report.staffDrawings.drawings > 0 && !report.staffDrawingsLeft;
}

export function staffDrawingsMessage(report: SeedReport): string {
  const { drawings, people } = report.staffDrawings;
  return `${drawings} drawing(s) by ${people} admin or moderator profile(s) on dev who aren't carried would stay on dev: production would start without them, their shapes and names, their bays and put-ins, and every row about them. Carry each such person with --repoint <their dev profile id> (their rows re-point to the founder), or accept the loss with --leave-staff-drawings.`;
}

/** Chunked audit snapshots missing a part that weren't left on dev. */
export function incompleteAudit(report: SeedReport): number {
  return report.chunked.incomplete - report.chunked.leftOnDev;
}

export function incompleteAuditMessage(report: SeedReport): string {
  return `auditSnapshots: ${incompleteAudit(report)} chunked audit snapshot(s) missing a part, so it can't be read whole for its profile ids. If dev holds the missing part, the export was cut short: take the snapshot again. If dev lacks it too, nothing restores it, and dev already can't read it (an undo of that action fails there): run with --leave-incomplete-audit, which leaves those snapshots' parts on dev, counted in the output; each action and its links still cross, and the action reads as having no snapshot, as a merge does.`;
}

/** The findings that stop the seed and fail the census, quiet conditions aside. */
export function seedFindings(report: SeedReport): number {
  return (
    report.unknownProfiles.size +
    report.dangling.size +
    (staffDrawingsAtStake(report) ? 1 : 0) +
    (incompleteAudit(report) > 0 ? 1 : 0)
  );
}

/**
 * Runs the seed over a snapshot: writes the seed ZIP when `out` is given, and reports in either case.
 * `stopOnFindings` false is the census: unknown profiles, dangling references and a dev that wasn't
 * quiet are reported rather than refused.
 */
export async function runSeed(
  snapshotPath: string,
  options: SeedOptions,
  out: ZipWriter | null,
  stopOnFindings = out !== null,
): Promise<SeedReport> {
  const snapshot = await openSnapshot(snapshotPath);
  checkTablesAgainstSchema(snapshot);
  checkNumbers(snapshot.tables, options.target);
  const profilesNumber = snapshot.tables.find((t) => t.name === 'profiles')?.number as number;

  const { ctx, notQuiet, roles, libraryDeltas, dropped, taskDeltas, droppedByRole, staffDrawers } =
    await readContext(snapshot, options);
  if (notQuiet.size > 0 && stopOnFindings) {
    const lines = [...notQuiet].map(([what, n]) => `${what}: ${n}; ${settleQuiet(what)}`);
    throw new Stop(
      `dev wasn't quiet when the snapshot was taken (§3.2); settle each, then take it again:\n  ${lines.join('\n  ')}`,
    );
  }
  const chunks = await planChunkedSnapshots(
    snapshot,
    ctx,
    profilesNumber,
    options.leaveIncompleteAudit === true,
  );

  const report: SeedReport = {
    tables: new Map(),
    unknownProfiles: new Map(),
    unknownRoles: new Map(),
    byProfile: new Map(),
    dangling: new Map(),
    profileRefs: new Map(),
    notQuiet,
    libraryCountsAdjusted: 0,
    taskCountsAdjusted: 0,
    referenceDrops: new Map(),
    referenceCleans: new Map(),
    droppedByRole,
    staffDrawings: {
      drawings: [...staffDrawers.values()].reduce((a, b) => a + b, 0),
      people: staffDrawers.size,
    },
    staffDrawingsLeft: options.leaveStaffDrawings === true,
    chunked: {
      incomplete: chunks.incomplete,
      leftOnDev: chunks.leftOnDev,
      splitRepointed: chunks.splitRepointed,
    },
    droppedBodies: ctx.droppedBodies.size,
    droppedBays: ctx.droppedBays.size,
    seedProfiles: ctx.seedProfiles.size,
  };
  const seen = (field: string, id: string, kind: 'founder' | 'repointed' | 'unknown') => {
    const refs = report.profileRefs.get(field) ?? { founder: 0, repointed: 0, unknown: 0 };
    refs[kind]++;
    report.profileRefs.set(field, refs);
    const mine = report.byProfile.get(id) ?? new Map<string, number>();
    mine.set(field, (mine.get(field) ?? 0) + 1);
    report.byProfile.set(id, mine);
    if (kind === 'unknown') {
      const byField = report.unknownProfiles.get(id) ?? new Map<string, number>();
      byField.set(field, (byField.get(field) ?? 0) + 1);
      report.unknownProfiles.set(id, byField);
    }
  };

  // Which tables' ids the closure needs, and the references waiting on them.
  const plans = new Map<string, TablePlan>();
  const targets = new Set<string>();
  for (const { name } of snapshot.tables) {
    const ruling = rulingOf(name) as TableRuling;
    if (!SEED_TABLES.has(name)) continue;
    const plan = planFor(name, ruling);
    plans.set(name, plan);
    for (const e of plan.edges) targets.add(e.target);
  }
  const written = new Map<string, Set<string>>([...targets].map((t) => [t, new Set<string>()]));
  const wanted = new Map<string, Map<string, Map<string, number>>>();

  if (out && snapshot.entries.has('README.md')) {
    await out.add('README.md', await entryText(snapshot, 'README.md'));
  }

  for (const { name } of snapshot.tables) {
    const ruling = rulingOf(name) as TableRuling;
    const count: TableCount = {
      ruling: ruling.ruling,
      rowsIn: 0,
      rowsOut: 0,
      byRule: 0,
      cascaded: 0,
      byTransform: 0,
      transformed: 0,
      repointed: 0,
    };
    report.tables.set(name, count);
    const plan = plans.get(name);
    const ids = written.get(name);

    async function* filtered(): AsyncGenerator<string> {
      for await (const line of rowsOf(snapshot, name)) {
        count.rowsIn++;
        if (!plan) continue;
        let row = parseRow(line, name);
        if (ruling.rows && !ROW_RULES[ruling.rows.name](row, ctx)) {
          count.byRule++;
          continue;
        }
        if (cascades(name, row, ctx)) {
          count.cascaded++;
          continue;
        }
        // A reference to a dropped row: the row goes, or the reference is cleaned once the row is
        // parsed to be changed. One with no treatment crosses and is found by the check below.
        const hits = hitsOf(name, row, dropped, 'seed', options.cleanReferences === true);
        if (hits.drop !== null) {
          count.cascaded++;
          tally(report.referenceDrops, hits.drop);
          continue;
        }
        // A row is written as it was read unless a transform or a re-point changes it; then it is
        // parsed again with its numbers kept, changed, and written from that (json.ts).
        const transform = ruling.transform;
        const needsRepoint = repointRow(
          row,
          plan,
          name,
          profilesNumber,
          ctx,
          () => undefined,
          false,
          chunks.parts,
        );
        let changed = needsRepoint;
        if (transform || needsRepoint || hits.clean.length > 0) {
          row = parseLossless(line, name);
          if (transform) {
            const result = TRANSFORMS[transform.name](row, ctx);
            if (result === 'dropped') {
              count.byTransform++;
              continue;
            }
            if (result === 'changed') {
              count.transformed++;
              changed = true;
            }
          }
          if (hits.clean.length > 0) {
            const lost = cleanRow(name, row, dropped, hits.clean, 'seed');
            for (const [field, n] of lost) tally(report.referenceCleans, field, n);
            if (!changed) count.transformed++;
            changed = true;
          }
        }
        repointRow(
          row,
          plan,
          name,
          profilesNumber,
          ctx,
          (field, id, kind) => {
            if (kind === 'repointed') count.repointed++;
            seen(field, id, kind);
          },
          needsRepoint,
          chunks.parts,
        );
        if (name === 'bodyLibraryCounts') {
          // The dropped bodies' rows come out of the tallies; a count that reaches zero goes.
          const next = adjustedCount(parseRow(line, name), libraryDeltas);
          if (next !== 'same') {
            report.libraryCountsAdjusted++;
            if (next === 'dropped') {
              count.byTransform++;
              continue;
            }
            if (!changed) row = parseLossless(line, name);
            row.count = countText(next);
            changed = true;
            count.transformed++;
          }
        }
        if (name === 'corpusTaskCounts') {
          const next = adjustedTaskCount(parseRow(line, name), taskDeltas);
          if (next !== 'same') {
            report.taskCountsAdjusted++;
            if (!changed) {
              row = parseLossless(line, name);
              count.transformed++;
            }
            row.count = countText(next);
            changed = true;
          }
        }
        const text = changed ? stringifyRow(row) : line;
        for (const edge of plan.edges) {
          for (const v of valuesAt(row, edge.path)) {
            if (typeof v !== 'string') continue;
            const byId = wanted.get(edge.target) ?? new Map<string, Map<string, number>>();
            const fields = byId.get(v) ?? new Map<string, number>();
            const key = `${name}.${edge.path}`;
            fields.set(key, (fields.get(key) ?? 0) + 1);
            byId.set(v, fields);
            wanted.set(edge.target, byId);
          }
        }
        ids?.add(row._id as string);
        count.rowsOut++;
        yield `${text}\n`;
      }
    }

    if (out) {
      await out.add(`${name}/documents.jsonl`, filtered());
      await out.add(`${name}/generated_schema.jsonl`, UNIFORM_SCHEMA);
    } else {
      for await (const _ of filtered());
    }
  }

  for (const id of report.unknownProfiles.keys())
    report.unknownRoles.set(id, roles.get(id) ?? 'absent');
  for (const [target, byId] of wanted) {
    const have = written.get(target) as Set<string>;
    for (const [id, fields] of byId) {
      if (have.has(id)) continue;
      for (const [field, n] of fields) {
        const key = `${field} → ${target}`;
        report.dangling.set(key, (report.dangling.get(key) ?? 0) + n);
      }
    }
  }

  // Every finding in one stop, each with its count, so one run tells the operator everything.
  if (stopOnFindings && seedFindings(report) > 0) {
    const parts: string[] = [];
    if (report.unknownProfiles.size > 0) {
      const lines = [...report.unknownProfiles].map(
        ([id, fields]) =>
          `${id}, ${report.unknownRoles.get(id)} (${[...fields].map(([f, n]) => `${f} ${n}`).join(', ')})`,
      );
      parts.push(
        `${report.unknownProfiles.size} profile id(s) in crossing rows are neither the founder's nor one to re-point:\n  ${lines.join('\n  ')}`,
      );
    }
    if (report.dangling.size > 0) parts.push(...danglingMessage(report.dangling));
    if (staffDrawingsAtStake(report)) parts.push(staffDrawingsMessage(report));
    if (incompleteAudit(report) > 0) parts.push(incompleteAuditMessage(report));
    throw new Stop(parts.join('\n'));
  }

  if (out) {
    await out.add(
      TABLES_ENTRY,
      snapshot.tables.map((t) => `${JSON.stringify({ name: t.name, id: t.number })}\n`).join(''),
    );
  }
  return report;
}
