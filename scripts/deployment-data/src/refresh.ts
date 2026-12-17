/**
 * **The refresh** (B07 §5): the refresh set read from production one table at a time, into a ZIP for
 * `convex import --replace` on dev, its `_tables` list trimmed to the set. Carry tables come through
 * the row rules and transforms ruled `both` (§2.1); people's tables are never asked for
 * (`source.ts`). B07-5's workflow wraps this; here it is a library and a command.
 *
 * **People's drawings stay off dev** (D464), as at the seed: a `source: user` body drawn by anyone
 * but the production staff named with `staff` is dropped, and with it every row that names it or its
 * bays at the top level; a put-in only loses the bay. So `waterBodies`, `waterBodySubAreas` and
 * `bodyLibraryRows` are read first, and `bodyLibraryCounts` lose the dropped bodies' share. A table
 * that needs one of those and wasn't asked for reads it for what it drops, without writing it. A
 * reference deeper in a row to a dropped drawing is counted, not refused: it is production's own
 * state, and the import leaves it as it is.
 *
 * Each table is read whole into a private temporary file before its entry is written, because a sync
 * can deliver a later version of a row it already sent; the file is read back once, skipping what was
 * replaced. Memory holds a table's ids, not its rows.
 *
 * **Table numbers.** A table with rows takes its number from their ids (all must agree). An empty
 * table has no id to read one from; it is listed with the *target's own* number for it, which is
 * always safe: no row crosses, so no id can disagree, and the import just empties dev's copy. A table
 * the target lacks stops the run (deploy dev first), as does one the source lacks.
 */

import { createReadStream } from 'node:fs';
import { appendFile, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removedCountDeltas } from '@skating/convex/libraryCounts';
import schema from '@skating/convex/schema';
import { REFRESH_TABLES, rulingOf, type TableRuling } from '@skating/convex/tableRulings';
import { fieldPaths, type ValidatorJson } from '@skating/convex/validatorPaths';
import { tableNumberOf } from './ids';
import { parseLossless, parseRow, type Row, stringifyRow, valuesAt } from './json';
import { adjustedCount, countText } from './libraryCountRows';
import {
  cascades,
  type RefreshContext,
  ROW_RULES,
  refreshContext,
  type SeedContext,
  TRANSFORMS,
} from './rules';
import { TABLES_ENTRY, UNIFORM_SCHEMA } from './snapshot';
import { type Source, syncTable } from './source';
import { Stop } from './stop';
import { checkNumbers, type TableNumbers } from './tableNumbers';
import { linesOf, type ZipWriter } from './zip';

export interface RefreshCount {
  rows: number;
  pages: number;
  number: number;
  /** Where the number came from: the rows' ids, or the target's own (an empty table). */
  numberFrom: 'rows' | 'target';
  transformed: number;
  /** Dropped by the table's transform. */
  dropped: number;
  /** Dropped by the table's row rule. */
  byRule: number;
  /** Dropped with a person's drawing or its bay. */
  cascaded: number;
}

export interface RefreshReport {
  tables: Map<string, RefreshCount>;
  /** People's drawings dropped, and their bays. */
  droppedBodies: number;
  droppedBays: number;
  /** How many production staff were named, whose drawings carry. */
  staff: number;
  /** Fields deeper in a written row that still name a dropped drawing or bay: `table.field` → n. */
  dangling: Map<string, number>;
  /** Count rows of the Bodies library moved or dropped to take the dropped bodies' rows out. */
  libraryCountsAdjusted: number;
  /** Tables read only for what they drop, not written. */
  readForContext: string[];
}

export interface RefreshOptions {
  /** A subset of the refresh set; all of it when absent. */
  only?: readonly string[];
  /** Production staff profile ids whose drawings carry (the founder's and each moderator's). */
  staff?: readonly string[];
  progress?: (table: string, count: RefreshCount) => void;
}

const ID = /"_id":"([0-9a-z]{31,37})"/;

const tables = schema.tables as unknown as Record<string, { validator: { json: ValidatorJson } }>;

/** The tables read before the rest, in this order: each tells the next what it drops. */
const CONTEXT_TABLES = ['waterBodies', 'waterBodySubAreas', 'bodyLibraryRows'] as const;

/** A table's top-level id fields, and every path in it to a body or a bay. */
function shapeOf(table: string) {
  const paths = fieldPaths(tables[table]?.validator.json ?? { type: 'missing' });
  const top = new Set(paths.filter((p) => !p.path.includes('.') && !p.path.includes('[')));
  return {
    namesBody: [...top].some((p) => p.path === 'waterBodyId'),
    namesBay: [...top].some((p) => p.path === 'subAreaId'),
    deep: paths.flatMap((p) =>
      p.kind === 'id' &&
      (p.table === 'waterBodies' || p.table === 'waterBodySubAreas') &&
      p.path !== 'waterBodyId' &&
      p.path !== 'subAreaId'
        ? [{ path: p.path, table: p.table }]
        : [],
    ),
  };
}

/** The context tables a set of tables needs read first. */
function contextFor(names: readonly string[]): Set<string> {
  const need = new Set<string>();
  for (const t of names) {
    const s = shapeOf(t);
    if (t !== 'waterBodies' && (s.namesBody || s.namesBay || s.deep.length > 0))
      need.add('waterBodies');
    if (t !== 'waterBodySubAreas' && (s.namesBay || s.deep.length > 0)) {
      need.add('waterBodies');
      need.add('waterBodySubAreas');
    }
    if (t === 'bodyLibraryCounts') {
      need.add('waterBodies');
      need.add('bodyLibraryRows');
    }
  }
  return need;
}

/** A table read into a temporary file, with the later versions of rows held aside. */
class TableBuffer {
  private inFile = new Set<string>();
  private stale = new Set<string>();
  private later = new Map<string, string>();
  private pending: string[] = [];

  constructor(private readonly file: string) {}

  async open(): Promise<void> {
    await writeFile(this.file, '', { mode: 0o600 });
  }

  async emit(id: string, text: string): Promise<void> {
    if (this.inFile.has(id)) {
      this.later.set(id, text);
      return;
    }
    this.inFile.add(id);
    this.pending.push(`${text}\n`);
    if (this.pending.length >= 2_000) await this.flush();
  }

  retract(id: string): void {
    if (this.inFile.has(id)) this.stale.add(id);
    this.later.delete(id);
  }

  async reset(): Promise<void> {
    this.inFile.clear();
    this.stale.clear();
    this.later.clear();
    this.pending = [];
    await truncate(this.file, 0);
  }

  async flush(): Promise<void> {
    if (this.pending.length === 0) return;
    await appendFile(this.file, this.pending.join(''));
    this.pending = [];
  }

  /** The table's live rows: the file's first versions not replaced, then the later versions. */
  async *rows(): AsyncGenerator<string> {
    await this.flush();
    for await (const line of linesOf(createReadStream(this.file))) {
      const id = ID.exec(line)?.[1];
      if (id === undefined) throw new Stop('a read row has no id');
      if (!this.stale.has(id)) yield line;
    }
    yield* this.later.values();
  }
}

interface Run {
  ctx: SeedContext & RefreshContext;
  libraryRows: Map<string, Row[]>;
  libraryDeltas: Map<string, number> | null;
  report: RefreshReport;
}

/** One table's rows through the refresh's rules and transforms, counting as it goes. */
async function* filtered(
  table: string,
  ruling: TableRuling,
  rows: AsyncIterable<string>,
  count: RefreshCount,
  numbers: Set<number>,
  run: Run,
): AsyncGenerator<string> {
  const rule = ruling.rows?.on === 'both' ? ROW_RULES[ruling.rows.name] : undefined;
  const transform = ruling.transform?.on === 'both' ? TRANSFORMS[ruling.transform.name] : undefined;
  const { ctx } = run;
  const shape = shapeOf(table);
  for await (const line of rows) {
    const plain = parseRow(line, table);
    if (rule && !rule(plain, ctx)) {
      count.byRule++;
      continue;
    }
    if (cascades(table, plain, ctx)) {
      if (table === 'bodyLibraryRows') {
        const body = plain.waterBodyId as string;
        run.libraryRows.set(body, [...(run.libraryRows.get(body) ?? []), plain]);
      }
      count.cascaded++;
      continue;
    }
    let text = line;
    let row: Row | null = null;
    if (transform) {
      row = parseLossless(line, table);
      const result = transform(row, ctx);
      if (result === 'dropped') {
        count.dropped++;
        continue;
      }
      if (result === 'changed') {
        count.transformed++;
        text = stringifyRow(row);
      } else row = null;
    }
    if (table === 'bodyLibraryCounts' && run.libraryDeltas) {
      const next = adjustedCount(plain, run.libraryDeltas);
      if (next !== 'same') {
        run.report.libraryCountsAdjusted++;
        if (next === 'dropped') {
          count.dropped++;
          continue;
        }
        row ??= parseLossless(line, table);
        row.count = countText(next);
        text = stringifyRow(row);
        count.transformed++;
      }
    }
    for (const p of shape.deep) {
      const dropped = p.table === 'waterBodies' ? ctx.droppedBodies : ctx.droppedBays;
      for (const v of valuesAt(row ?? plain, p.path)) {
        if (typeof v === 'string' && dropped.has(v)) {
          const key = `${table}.${p.path}`;
          run.report.dangling.set(key, (run.report.dangling.get(key) ?? 0) + 1);
        }
      }
    }
    const id = ID.exec(line)?.[1];
    const number = id === undefined ? null : tableNumberOf(id);
    if (number === null) throw new Stop(`${table}: a row whose id isn't a Convex id`);
    numbers.add(number);
    count.rows++;
    yield `${text}\n`;
  }
}

/** Drains a generator for its side effects: a context table read and not written. */
async function drain(rows: AsyncIterable<string>): Promise<void> {
  for await (const _ of rows);
}

/**
 * What a context table drops, read before its rows are written, so a row deeper in the same table
 * (a body merged into a dropped one) is counted against the whole set: the people's drawings the
 * `waterBodies` rule drops (none if it isn't ruled `both`), and their bays.
 */
async function readDrops(table: string, rows: AsyncIterable<string>, run: Run): Promise<void> {
  const { ctx } = run;
  const ruling = rulingOf(table) as TableRuling;
  const rule = ruling.rows?.on === 'both' ? ROW_RULES[ruling.rows.name] : undefined;
  if (table === 'waterBodies' && rule) {
    for await (const line of rows) {
      const b = parseRow(line, table);
      if (!rule(b, ctx)) ctx.droppedBodies.add(b._id as string);
    }
  }
  if (table === 'waterBodySubAreas' && ctx.droppedBodies.size > 0) {
    for await (const line of rows) {
      const bay = parseRow(line, table);
      if (ctx.droppedBodies.has(bay.waterBodyId as string)) ctx.droppedBays.add(bay._id as string);
    }
  }
}

/**
 * Reads the refresh set (or a subset of it) from `source` and writes the refresh ZIP. Stops before
 * writing anything if a table isn't in the refresh set, and before finishing on a number the target
 * uses for another table.
 */
export async function runRefresh(
  source: Source,
  target: TableNumbers,
  out: ZipWriter,
  options: RefreshOptions = {},
): Promise<RefreshReport> {
  const names = [...(options.only ?? [...REFRESH_TABLES])].sort();
  for (const t of names) {
    if (!REFRESH_TABLES.has(t)) throw new Stop(`refused: ${t} is not in the refresh set`);
    if (!target.has(t)) throw new Stop(`the target has no ${t}; deploy it first`);
  }
  const staff = options.staff ?? [];
  const staffNumbers = new Set(staff.map((id) => tableNumberOf(id)));
  if (staffNumbers.has(null) || staffNumbers.size > 1) {
    throw new Stop('--staff takes production profile ids, comma-separated');
  }
  const asked = new Set(names);
  const context = contextFor(names);
  const order = [
    ...CONTEXT_TABLES.filter((t) => asked.has(t) || context.has(t)),
    ...names.filter((t) => !(CONTEXT_TABLES as readonly string[]).includes(t)),
  ];
  const run: Run = {
    ctx: refreshContext(staff),
    libraryRows: new Map(),
    libraryDeltas: null,
    report: {
      tables: new Map(),
      droppedBodies: 0,
      droppedBays: 0,
      staff: staff.length,
      dangling: new Map(),
      libraryCountsAdjusted: 0,
      readForContext: order.filter((t) => !asked.has(t)),
    },
  };
  const dir = await mkdtemp(join(tmpdir(), 'deployment-data-'));
  try {
    for (const table of order) {
      const ruling = rulingOf(table) as TableRuling;
      const buffer = new TableBuffer(join(dir, `${table}.jsonl`));
      await buffer.open();
      const read = await syncTable(source, table, buffer);
      if (!read.exists) throw new Stop(`the source holds no ${table}`);
      const count: RefreshCount = {
        rows: 0,
        pages: read.pages,
        number: target.get(table) as number,
        numberFrom: 'target',
        transformed: 0,
        dropped: 0,
        byRule: 0,
        cascaded: 0,
      };
      if (table === 'bodyLibraryCounts') {
        run.libraryDeltas = removedCountDeltas([
          ...run.libraryRows.values(),
        ] as unknown as Parameters<typeof removedCountDeltas>[0]);
      }
      await readDrops(table, buffer.rows(), run);
      const numbers = new Set<number>();
      const rows = filtered(table, ruling, buffer.rows(), count, numbers, run);
      if (!asked.has(table)) {
        await drain(rows);
        await rm(join(dir, `${table}.jsonl`), { force: true });
        continue;
      }
      await out.add(`${table}/documents.jsonl`, rows);
      await out.add(`${table}/generated_schema.jsonl`, UNIFORM_SCHEMA);
      if (numbers.size > 1) throw new Stop(`${table}: its rows carry more than one table number`);
      const [fromRows] = numbers;
      if (fromRows !== undefined) {
        count.number = fromRows;
        count.numberFrom = 'rows';
      }
      if (count.rows + count.dropped + count.byRule + count.cascaded !== read.rows)
        throw new Stop(`${table}: rows went missing`);
      run.report.tables.set(table, count);
      options.progress?.(table, count);
      await rm(join(dir, `${table}.jsonl`), { force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  run.report.droppedBodies = run.ctx.droppedBodies.size;
  run.report.droppedBays = run.ctx.droppedBays.size;
  const listed = names.map((name) => ({
    name,
    number: (run.report.tables.get(name) as RefreshCount).number,
  }));
  checkNumbers(listed, target);
  await out.add(
    TABLES_ENTRY,
    listed.map((t) => `${JSON.stringify({ name: t.name, id: t.number })}\n`).join(''),
  );
  // In the order asked for (sorted), whatever order they were read in.
  run.report.tables = new Map(names.map((t) => [t, run.report.tables.get(t) as RefreshCount]));
  return run.report;
}
