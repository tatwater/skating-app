/**
 * **References to dropped rows** (B07 §2.1, the ruling of 2026-12-17): nothing that crosses, at the
 * seed or on a refresh, names a row that didn't. A row naming a dropped body or bay at its top level
 * goes with it (the cascade, `rules.ts`); a reference anywhere else is treated as the rulings say
 * (`ON_A_DROPPED_ROW`): the row goes, or its list loses the whole entry. A reference the rulings
 * give no treatment stops the run, naming its field.
 *
 * A reference can only name a dropped row once that row's table has been read, so the refresh reads a
 * table after every table its drops depend on (`dependsOn`), and the seed learns those tables' drops
 * in its first read.
 */

import schema from '@skating/convex/schema';
import {
  ON_A_DROPPED_ROW,
  type OnDroppedRow,
  REFRESH_TABLES,
  rulingOf,
} from '@skating/convex/tableRulings';
import { TASK_COUNTED_TABLES } from '@skating/convex/taskCounts';
import { fieldPaths, type ValidatorJson } from '@skating/convex/validatorPaths';
import { type Row, valuesAt } from './json';

/** At the seed, every rule and transform applies; on a refresh, those ruled `both`. */
export type At = 'seed' | 'refresh';

/** The rows dropped so far, by table. */
export type Dropped = ReadonlyMap<string, ReadonlySet<string>>;

export interface Reference {
  /** `table.path`, as the rulings key it. */
  key: string;
  path: string;
  target: string;
  /** The treatment, or null: a reference to a dropped row here stops the run. */
  on: OnDroppedRow | null;
}

const tables = schema.tables as unknown as Record<string, { validator: { json: ValidatorJson } }>;

/** The cascade's own fields (`cascades`): a row naming a dropped body or bay here goes with it. */
const CASCADE: Readonly<Record<string, string>> = {
  waterBodyId: 'waterBodies',
  subAreaId: 'waterBodySubAreas',
};

/** Count tables, and the tables whose dropped rows they lose. */
export const COUNTED_FROM: Readonly<Record<string, readonly string[]>> = {
  bodyLibraryCounts: ['bodyLibraryRows'],
  corpusTaskCounts: TASK_COUNTED_TABLES,
};

function idPaths(table: string): { path: string; table: string }[] {
  return fieldPaths(tables[table]?.validator.json ?? { type: 'missing' }).flatMap((p) =>
    p.kind === 'id' ? [{ path: p.path, table: p.table }] : [],
  );
}

const dropsMemo: Record<At, Map<string, boolean>> = { seed: new Map(), refresh: new Map() };

/**
 * Whether the write can drop rows of `table`: by its row rule or a transform that applies, by the
 * cascade, or by a reference treated so that the row goes.
 */
export function canDrop(table: string, at: At): boolean {
  const memo = dropsMemo[at];
  const known = memo.get(table);
  if (known !== undefined) return known;
  // A table is taken as dropping nothing while its own answer is worked out (a reference to itself).
  memo.set(table, false);
  const ruling = rulingOf(table);
  const applies = (x: { on: string } | undefined) =>
    x !== undefined && (at === 'seed' || x.on === 'both');
  const answer =
    ruling !== undefined &&
    (applies(ruling.rows) ||
      applies(ruling.transform) ||
      idPaths(table).some((p) => {
        if (CASCADE[p.path] === p.table) return canDrop(p.table, at);
        const on = ON_A_DROPPED_ROW[`${table}.${p.path}`];
        const takesRow =
          on?.treat === 'drop' || (on?.treat === 'clean' && on.whenEmpty === 'dropIfOpen');
        return takesRow && canDrop(p.table, at);
      }));
  memo.set(table, answer);
  return answer;
}

const refsMemo: Record<At, Map<string, Reference[]>> = { seed: new Map(), refresh: new Map() };

/**
 * A table's references that can name a dropped row: every id field, at any depth, into a refreshed
 * table whose rows the write can drop, except the cascade's own fields.
 */
export function referencesOf(table: string, at: At): Reference[] {
  const memo = refsMemo[at];
  let refs = memo.get(table);
  if (refs === undefined) {
    refs = idPaths(table).flatMap((p) => {
      if (CASCADE[p.path] === p.table) return [];
      if (!REFRESH_TABLES.has(p.table) || !canDrop(p.table, at)) return [];
      const key = `${table}.${p.path}`;
      return [{ key, path: p.path, target: p.table, on: ON_A_DROPPED_ROW[key] ?? null }];
    });
    memo.set(table, refs);
  }
  return refs;
}

/**
 * The tables whose drops decide what becomes of `table`'s rows: what its cascade and references
 * name, and what its counts are counted from. Never `table` itself.
 */
export function dependsOn(table: string, at: At): string[] {
  const out = new Set<string>();
  for (const p of idPaths(table)) {
    if (CASCADE[p.path] === p.table && canDrop(p.table, at)) out.add(p.table);
  }
  for (const r of referencesOf(table, at)) out.add(r.target);
  for (const t of COUNTED_FROM[table] ?? []) out.add(t);
  out.delete(table);
  return [...out].sort();
}

/** The tables to read, each after every table it depends on, the names given first among equals. */
export function readOrder(names: readonly string[], at: At): string[] {
  const order: string[] = [];
  const placed = new Set<string>();
  const visit = (t: string) => {
    if (placed.has(t)) return;
    placed.add(t);
    for (const d of dependsOn(t, at)) visit(d);
    order.push(t);
  };
  for (const t of names) visit(t);
  return order;
}

/** What a row's references to dropped rows ask for. */
export interface Hits {
  /** The field that takes the row with it, if any. */
  drop: string | null;
  /** Fields to clean. */
  clean: string[];
  /** Fields that name a dropped row and have no treatment. */
  stop: string[];
}

const NONE: Hits = Object.freeze({ drop: null, clean: [], stop: [] }) as Hits;

/** What a row's references to the rows dropped so far ask for. Reads the row; changes nothing. */
export function hitsOf(table: string, row: Row, dropped: Dropped, at: At): Hits {
  let hits: Hits | null = null;
  for (const ref of referencesOf(table, at)) {
    const gone = dropped.get(ref.target);
    if (gone === undefined || gone.size === 0) continue;
    const values = valuesAt(row, ref.path).filter((v): v is string => typeof v === 'string');
    if (!values.some((v) => gone.has(v))) continue;
    hits ??= { drop: null, clean: [], stop: [] };
    const on = ref.on;
    if (on === null) hits.stop.push(ref.key);
    else if (on.treat === 'drop') hits.drop ??= ref.key;
    else if (
      on.treat === 'clean' &&
      on.whenEmpty === 'dropIfOpen' &&
      row.status === 'open' &&
      values.every((v) => gone.has(v))
    )
      hits.drop ??= ref.key;
    else hits.clean.push(ref.key);
  }
  return hits ?? NONE;
}

/** Cleans a row's references to dropped rows, in place (`keys` from `hitsOf`). */
export function cleanRow(
  table: string,
  row: Row,
  dropped: Dropped,
  keys: readonly string[],
  at: At,
): void {
  for (const key of keys) {
    const ref = referencesOf(table, at).find((r) => r.key === key);
    const on = ref?.on;
    if (!ref || !on || on.treat === 'drop') throw new Error(`${key} isn't a reference to clean`);
    const gone = dropped.get(ref.target) as ReadonlySet<string>;
    // `list[]` or `list[].field` (the rulings' test holds every treated path to these two shapes).
    const [list = '', rest = ''] = ref.path.split('[]');
    const field = rest.slice(1);
    const items = Array.isArray(row[list]) ? (row[list] as unknown[]) : [];
    const named = (item: unknown) => gone.has((field ? (item as Row)[field] : item) as string);
    const keep = items.map((item) => !named(item));
    row[list] = items.filter((_, i) => keep[i]);
    const beside = on.alongside;
    if (beside !== undefined && Array.isArray(row[beside])) {
      row[beside] = (row[beside] as unknown[]).filter((_, i) => keep[i]);
    }
    if ((row[list] as unknown[]).length === 0 && on.whenEmpty !== 'keep') {
      delete row[list];
      if (beside !== undefined) delete row[beside];
    }
  }
}

/** Adds one to `field`'s tally. */
export function tally(map: Map<string, number>, field: string): void {
  map.set(field, (map.get(field) ?? 0) + 1);
}
