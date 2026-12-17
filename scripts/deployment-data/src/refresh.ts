/**
 * **The refresh** (B07 §5): the refresh set read from production one table at a time, into a ZIP for
 * `convex import --replace` on dev, its `_tables` list trimmed to the set. Carry tables come through
 * the row rules and transforms ruled `both` (§2.1); people's tables are never asked for
 * (`source.ts`). B07-5's workflow wraps this; here it is a library and a command.
 *
 * **People's drawings stay off dev** (D464), as at the seed: a `source: user` body drawn by anyone
 * but the production staff named with `staff` is dropped, and with it every row that names it or its
 * bays at the top level; a put-in only loses the bay. **Nothing that crosses names a row that
 * didn't** (the ruling of 2026-12-17): a reference deeper in a row to any dropped row is treated as
 * the rulings say (`references.ts`): the row goes, its list loses the entry, or the field goes; one
 * they give no treatment stops the run, every such field named with its count, once the whole set is
 * read. So each table is read after the tables its drops depend on (`readOrder`); one that wasn't
 * asked for is read for what it drops, without writing it. The Bodies library's counts and the
 * Corpus queue's lose what the dropped rows stood in.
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
import { REFRESH_TABLES, rulingOf, type TableRuling } from '@skating/convex/tableRulings';
import { TASK_COUNTED_TABLES, taskCountKeysOf } from '@skating/convex/taskCounts';
import { tableNumberOf } from './ids';
import { parseLossless, parseRow, type Row, stringifyRow } from './json';
import { adjustedCount, adjustedTaskCount, countText } from './libraryCountRows';
import { cleanRow, hitsOf, readOrder, referencesOf, tally } from './references';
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
  /** Dropped with a row the refresh dropped: a person's drawing, its bay, or a row naming one. */
  cascaded: number;
}

export interface RefreshReport {
  tables: Map<string, RefreshCount>;
  /** People's drawings dropped, and their bays. */
  droppedBodies: number;
  droppedBays: number;
  /** How many production staff were named, whose drawings carry. */
  staff: number;
  /** Rows dropped for a reference to a dropped row, by `table.field`. */
  referenceDrops: Map<string, number>;
  /** Rows whose references to dropped rows were cleaned or unset, by `table.field`. */
  referenceCleans: Map<string, number>;
  /** Count rows of the Bodies library moved or dropped to take the dropped bodies' rows out. */
  libraryCountsAdjusted: number;
  /** Count rows of the Corpus queue moved to take the dropped tasks and place names out. */
  taskCountsAdjusted: number;
  /** Tables read only for what they drop, not written. */
  readForContext: string[];
}

export interface RefreshOptions {
  /** A subset of the refresh set; all of it when absent. */
  only?: readonly string[];
  /**
   * Production staff profile ids whose drawings carry (the founder's and each moderator's); none
   * keeps every drawing on production. The command requires it, as ids or `none`.
   */
  staff?: readonly string[];
  progress?: (table: string, count: RefreshCount) => void;
}

const ID = /"_id":"([0-9a-z]{31,37})"/;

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
  /** Every row dropped so far, by table; the drawings and bays are the context's own sets. */
  dropped: Map<string, Set<string>>;
  libraryRows: Map<string, Row[]>;
  libraryDeltas: Map<string, number> | null;
  /** What the dropped tasks and place names took out of each Corpus queue count. */
  taskDeltas: Map<string, number>;
  /** Fields naming a dropped row that the rulings give no treatment, with their counts. */
  stops: Map<string, number>;
  report: RefreshReport;
}

/** Why a row doesn't cross, by its count's name; null when it does. */
type Gone = 'byRule' | 'cascaded' | 'dropped' | null;

interface Decision {
  gone: Gone;
  /** The reference that took the row with it. */
  field: string | null;
  /** The row as it is to be written, when something changed it. */
  row: Row | null;
  /** The fields cleaned, when the row crosses. */
  cleaned: readonly string[];
  stop: readonly string[];
}

/** What becomes of one row: the rule, the cascade, a reference, the transform, then the clean. */
function decide(table: string, ruling: TableRuling, line: string, plain: Row, run: Run): Decision {
  const { ctx } = run;
  const rule = ruling.rows?.on === 'both' ? ROW_RULES[ruling.rows.name] : undefined;
  const transform = ruling.transform?.on === 'both' ? TRANSFORMS[ruling.transform.name] : undefined;
  const none = { field: null, row: null, cleaned: [], stop: [] };
  if (rule && !rule(plain, ctx)) return { ...none, gone: 'byRule' };
  if (cascades(table, plain, ctx)) return { ...none, gone: 'cascaded' };
  const hits = hitsOf(table, plain, run.dropped, 'refresh');
  if (hits.drop !== null) return { ...none, gone: 'cascaded', field: hits.drop };
  let row: Row | null = null;
  if (transform) {
    const lossless = parseLossless(line, table);
    const result = transform(lossless, ctx);
    if (result === 'dropped') return { ...none, gone: 'dropped' };
    if (result === 'changed') row = lossless;
  }
  if (hits.clean.length > 0) {
    row ??= parseLossless(line, table);
    cleanRow(table, row, run.dropped, hits.clean, 'refresh');
  }
  return { gone: null, field: null, row, cleaned: hits.clean, stop: hits.stop };
}

/** A row that doesn't cross: kept for what references it, and for the counts it stood in. */
function noteDropped(table: string, plain: Row, run: Run): void {
  let ids = run.dropped.get(table);
  if (ids === undefined) {
    ids = new Set();
    run.dropped.set(table, ids);
  }
  ids.add(plain._id as string);
  if (table === 'bodyLibraryRows') {
    const body = plain.waterBodyId as string;
    run.libraryRows.set(body, [...(run.libraryRows.get(body) ?? []), plain]);
  }
  if ((TASK_COUNTED_TABLES as readonly string[]).includes(table)) {
    const keys = taskCountKeysOf(table as (typeof TASK_COUNTED_TABLES)[number], plain as never);
    for (const key of keys) run.taskDeltas.set(key, (run.taskDeltas.get(key) ?? 0) - 1);
  }
}

/**
 * One table's rows through the refresh's rules, references and transforms, counting as it goes. A
 * table read only for what it drops (`written` false) records its drops and none of its findings.
 */
async function* filtered(
  table: string,
  ruling: TableRuling,
  rows: AsyncIterable<string>,
  count: RefreshCount,
  numbers: Set<number>,
  run: Run,
  written: boolean,
): AsyncGenerator<string> {
  for await (const line of rows) {
    const plain = parseRow(line, table);
    const d = decide(table, ruling, line, plain, run);
    if (d.gone !== null) {
      noteDropped(table, plain, run);
      count[d.gone]++;
      if (written && d.field !== null) tally(run.report.referenceDrops, d.field);
      continue;
    }
    let row = d.row;
    if (written) {
      for (const field of d.cleaned) tally(run.report.referenceCleans, field);
      for (const field of d.stop) tally(run.stops, field);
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
      }
    }
    if (table === 'corpusTaskCounts') {
      const next = adjustedTaskCount(plain, run.taskDeltas);
      if (next !== 'same') {
        run.report.taskCountsAdjusted++;
        row ??= parseLossless(line, table);
        row.count = countText(next);
      }
    }
    if (row !== null) count.transformed++;
    const id = plain._id as string;
    const number = tableNumberOf(id);
    if (number === null) throw new Stop(`${table}: a row whose id isn't a Convex id`);
    numbers.add(number);
    count.rows++;
    yield `${row === null ? line : stringifyRow(row)}\n`;
  }
}

/** Drains a generator for its side effects: a context table read and not written. */
async function drain(rows: AsyncIterable<string>): Promise<void> {
  for await (const _ of rows);
}

/**
 * A table that names its own rows (a body merged into another, a run's parent) learns what it drops
 * before its rows are written, so a reference to a later row is judged against the whole set.
 */
async function readOwnDrops(table: string, rows: AsyncIterable<string>, run: Run): Promise<void> {
  if (!referencesOf(table, 'refresh').some((r) => r.target === table)) return;
  const ruling = rulingOf(table) as TableRuling;
  for await (const line of rows) {
    const plain = parseRow(line, table);
    if (decide(table, ruling, line, plain, run).gone !== null) {
      let ids = run.dropped.get(table);
      if (ids === undefined) {
        ids = new Set();
        run.dropped.set(table, ids);
      }
      ids.add(plain._id as string);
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
  // Production's profiles carry the number the seed gave them, which is dev's: the seed's import
  // created every table under dev's numbers (README, "What the files look like").
  const profiles = target.get('profiles');
  if (staff.length > 0 && profiles === undefined) {
    throw new Stop('the target’s table list has no profiles, so --staff can’t be checked');
  }
  if (staff.some((id) => tableNumberOf(id) !== profiles)) {
    throw new Stop(
      '--staff takes production profile ids, comma-separated (or none): each must be an id from the profiles table',
    );
  }
  const asked = new Set(names);
  const order = readOrder(names, 'refresh');
  const ctx = refreshContext(staff);
  const run: Run = {
    ctx,
    dropped: new Map([
      ['waterBodies', ctx.droppedBodies],
      ['waterBodySubAreas', ctx.droppedBays],
    ]),
    libraryRows: new Map(),
    libraryDeltas: null,
    taskDeltas: new Map(),
    stops: new Map(),
    report: {
      tables: new Map(),
      droppedBodies: 0,
      droppedBays: 0,
      staff: staff.length,
      referenceDrops: new Map(),
      referenceCleans: new Map(),
      libraryCountsAdjusted: 0,
      taskCountsAdjusted: 0,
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
      await readOwnDrops(table, buffer.rows(), run);
      const numbers = new Set<number>();
      const rows = filtered(table, ruling, buffer.rows(), count, numbers, run, asked.has(table));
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
  // Every finding in one stop, each with its count, once the whole set is read.
  if (run.stops.size > 0) {
    const lines = [...run.stops].sort().map(([field, n]) => `${field}: ${n}`);
    throw new Stop(
      `${run.stops.size} field(s) name a row the refresh dropped, and the rulings give them no treatment (B07 §2.1):\n  ${lines.join('\n  ')}`,
    );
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
