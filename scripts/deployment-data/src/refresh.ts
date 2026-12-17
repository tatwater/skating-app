/**
 * **The refresh** (B07 §5): the refresh set read from production one table at a time, into a ZIP for
 * `convex import --replace` on dev, its `_tables` list trimmed to the set. Carry tables come whole,
 * through the transforms that apply on every refresh (§2.1); people's tables are never asked for
 * (`source.ts`). B07-5's workflow wraps this; here it is a library and a command.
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
import { REFRESH_TABLES, rulingOf, type TableRuling } from '@skating/convex/tableRulings';
import { tableNumberOf } from './ids';
import { parseLossless, stringifyRow } from './json';
import { TRANSFORMS } from './rules';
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
  dropped: number;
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

/** One table's rows through the refresh's transforms, counting as it goes. */
async function* transformed(
  table: string,
  ruling: TableRuling,
  rows: AsyncIterable<string>,
  count: RefreshCount,
  numbers: Set<number>,
): AsyncGenerator<string> {
  const transform = ruling.transform?.on === 'both' ? ruling.transform.name : undefined;
  for await (const line of rows) {
    let text = line;
    if (transform) {
      const row = parseLossless(line, table);
      const result = TRANSFORMS[transform](row, null);
      if (result === 'dropped') {
        count.dropped++;
        continue;
      }
      if (result === 'changed') {
        count.transformed++;
        text = stringifyRow(row);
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

/**
 * Reads the refresh set (or a subset of it) from `source` and writes the refresh ZIP. Stops before
 * writing anything if a table isn't in the refresh set, and before finishing on a number the target
 * uses for another table.
 */
export async function runRefresh(
  source: Source,
  target: TableNumbers,
  out: ZipWriter,
  only?: readonly string[],
  progress?: (table: string, count: RefreshCount) => void,
): Promise<Map<string, RefreshCount>> {
  const names = [...(only ?? [...REFRESH_TABLES])].sort();
  for (const t of names) {
    if (!REFRESH_TABLES.has(t)) throw new Stop(`refused: ${t} is not in the refresh set`);
    if (!target.has(t)) throw new Stop(`the target has no ${t}; deploy it first`);
  }
  const dir = await mkdtemp(join(tmpdir(), 'deployment-data-'));
  const counts = new Map<string, RefreshCount>();
  try {
    for (const table of names) {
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
      };
      const numbers = new Set<number>();
      await out.add(
        `${table}/documents.jsonl`,
        transformed(table, ruling, buffer.rows(), count, numbers),
      );
      await out.add(`${table}/generated_schema.jsonl`, UNIFORM_SCHEMA);
      if (numbers.size > 1) throw new Stop(`${table}: its rows carry more than one table number`);
      const [fromRows] = numbers;
      if (fromRows !== undefined) {
        count.number = fromRows;
        count.numberFrom = 'rows';
      }
      if (count.rows + count.dropped !== read.rows) throw new Stop(`${table}: rows went missing`);
      counts.set(table, count);
      progress?.(table, count);
      await rm(join(dir, `${table}.jsonl`), { force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const listed = names.map((name) => ({ name, number: (counts.get(name) as RefreshCount).number }));
  checkNumbers(listed, target);
  await out.add(
    TABLES_ENTRY,
    listed.map((t) => `${JSON.stringify({ name: t.name, id: t.number })}\n`).join(''),
  );
  return counts;
}
