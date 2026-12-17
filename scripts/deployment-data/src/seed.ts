/**
 * **The seed** (B07 §3.3): a snapshot ZIP of dev in, the seed ZIP out, by the rulings' row rules and
 * transforms; every staff id re-pointed to the founder's (§2.4); the group archive carried once
 * (§2.5). Every table the snapshot lists stays listed with its number, so production's table numbers
 * are dev's; a table that doesn't cross is written empty.
 *
 * Two reads of the snapshot: the first learns what the rules need (profiles, the audit rows, the
 * drawn bodies and their bays, the groups, any pending mail), the second writes. Each row is parsed
 * once to read it and written back as read unless something in it changes (`json.ts`).
 *
 * It stops, naming tables, fields and counts — never a row — on: a layout it doesn't know; a table
 * the schema doesn't hold, or a schema table the snapshot lacks; a table number the target uses for
 * another table; a pending group message; a profile id in a crossing row that is neither the
 * founder's nor one to re-point (with that id, the only id it ever prints); and a reference, after
 * the filter, to a row that didn't cross. The census (`census.ts`) runs the same pass without an
 * output and reports instead of stopping.
 */

import schema from '@skating/convex/schema';
import {
  MAY_DANGLE,
  RULE_CONSTANTS,
  rulingOf,
  SEED_TABLES,
  type TableRuling,
} from '@skating/convex/tableRulings';
import { fieldPaths, type ValidatorJson } from '@skating/convex/validatorPaths';
import { tableNumberOf } from './ids';
import {
  mapEveryString,
  mapStringsAt,
  parseLossless,
  parseRow,
  type Row,
  stringifyRow,
  valuesAt,
} from './json';
import {
  auditRowCarries,
  BODY_BOUND_TARGETS,
  bodyStaysOnDev,
  cascades,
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
  /** Left out because they name a dropped body or bay. */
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
  pendingGroupMail: number;
  droppedBodies: number;
  droppedBays: number;
  seedProfiles: number;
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
    const allowed = Object.hasOwn(MAY_DANGLE, `${table}.${p.path}`);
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

/** The first read: the context the row rules need. Stops on a founder or re-point it can't vouch for. */
export async function readContext(
  snapshot: Snapshot,
  options: Pick<SeedOptions, 'founder' | 'repoint' | 'founderClerkUserId'>,
): Promise<{ ctx: SeedContext; pendingGroupMail: number; roles: ReadonlyMap<string, string> }> {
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
  const repoint = new Set(options.repoint);
  for (const id of repoint) {
    const r = role.get(id);
    if (id === options.founder || seedProfiles.has(id) || (r !== 'admin' && r !== 'moderator')) {
      // Named by its place in the argument, never by id: a mistyped id may be a skater's.
      const place = [...repoint].indexOf(id) + 1;
      throw new Stop(`re-point ${place} (as given) isn’t another staff profile in the snapshot`);
    }
  }
  const carriedStaff = new Set([options.founder, ...repoint]);

  const carriedGroups = new Set<string>();
  for await (const line of rowsOf(snapshot, 'skatingGroups')) {
    const g = parseRow(line, 'skatingGroups');
    if (g.test === false) carriedGroups.add(g._id as string);
  }
  let pendingGroupMail = 0;
  for await (const line of rowsOf(snapshot, 'groupMail')) {
    if (parseRow(line, 'groupMail').status === 'pending') pendingGroupMail++;
  }

  const droppedBodies = new Set<string>();
  for await (const line of rowsOf(snapshot, 'waterBodies')) {
    const b = parseRow(line, 'waterBodies');
    if (bodyStaysOnDev(b, carriedStaff)) droppedBodies.add(b._id as string);
  }
  const droppedBays = new Set<string>();
  if (droppedBodies.size > 0) {
    for await (const line of rowsOf(snapshot, 'waterBodySubAreas')) {
      const bay = parseRow(line, 'waterBodySubAreas');
      if (droppedBodies.has(bay.waterBodyId as string)) droppedBays.add(bay._id as string);
    }
  }
  // Rows an audit row can be about that go with a dropped body: their audit rows stay too.
  const droppedTargets = new Set<string>([...droppedBodies, ...droppedBays]);
  if (droppedBodies.size > 0) {
    for (const table of BODY_BOUND_TARGETS) {
      for await (const line of rowsOf(snapshot, table)) {
        const r = parseRow(line, table);
        if (cascades(table, r, { droppedBodies, droppedBays })) droppedTargets.add(r._id as string);
      }
    }
  }

  const keptActions = new Set<string>();
  const mergeActions = new Set<string>();
  for await (const line of rowsOf(snapshot, 'moderationActions')) {
    const a = parseRow(line, 'moderationActions');
    if (!auditRowCarries(a, { seedProfiles, carriedGroups })) continue;
    if (droppedTargets.has(a.targetId as string)) continue;
    keptActions.add(a._id as string);
    if (a.action === RULE_CONSTANTS.mergeAction) mergeActions.add(a._id as string);
  }

  return {
    ctx: {
      founder: options.founder,
      repoint,
      carriedStaff,
      seedProfiles,
      keptActions,
      mergeActions,
      droppedBodies,
      droppedBays,
      carriedGroups,
      ...(options.founderClerkUserId !== undefined
        ? { founderClerkUserId: options.founderClerkUserId }
        : {}),
    },
    pendingGroupMail,
    roles: new Map([...role].map(([id, r]) => [id, seedProfiles.has(id) ? 'seed' : r])),
  };
}

/** Checks the snapshot's tables against the schema: no orphan, none missing. */
export function checkTablesAgainstSchema(snapshot: Snapshot): void {
  const listed = new Set(snapshot.tables.map((t) => t.name));
  const orphans = [...listed].filter((t) => rulingOf(t) === undefined);
  if (orphans.length > 0) {
    throw new Stop(
      `the snapshot holds tables the schema doesn't (delete them on dev first): ${orphans.join(', ')}`,
    );
  }
  const missing = Object.keys(tables).filter((t) => !listed.has(t));
  if (missing.length > 0) {
    throw new Stop(`the snapshot lacks schema tables (deploy dev first): ${missing.join(', ')}`);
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
    const mapped = mapEveryString(row[path], visit(`${table}.${path}`));
    if (apply) row[path] = mapped;
  }
  return changes;
}

/**
 * Runs the seed over a snapshot: writes the seed ZIP when `out` is given, and reports in either case.
 * `stopOnFindings` false is the census: unknown profiles, dangling references and pending mail are
 * reported rather than refused.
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

  const { ctx, pendingGroupMail, roles } = await readContext(snapshot, options);
  if (pendingGroupMail > 0 && stopOnFindings) {
    throw new Stop(
      `groupMail holds ${pendingGroupMail} pending message(s); take the snapshot once none is pending`,
    );
  }

  const report: SeedReport = {
    tables: new Map(),
    unknownProfiles: new Map(),
    unknownRoles: new Map(),
    byProfile: new Map(),
    dangling: new Map(),
    profileRefs: new Map(),
    pendingGroupMail,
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
        if (ruling.rows && !ROW_RULES[ruling.rows](row, ctx)) {
          count.byRule++;
          continue;
        }
        if (cascades(name, row, ctx)) {
          count.cascaded++;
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
        );
        let changed = needsRepoint;
        if (transform || needsRepoint) {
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
        );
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
  if (stopOnFindings && (report.unknownProfiles.size > 0 || report.dangling.size > 0)) {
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
    if (report.dangling.size > 0) {
      const lines = [...report.dangling].sort().map(([k, n]) => `${k}: ${n}`);
      parts.push(
        `${report.dangling.size} field(s) reference rows that didn't cross:\n  ${lines.join('\n  ')}`,
      );
    }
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
