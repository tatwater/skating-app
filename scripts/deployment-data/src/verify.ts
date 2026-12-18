/**
 * **Verify**: two exports compared table by table, as the rehearsal's `cmp` did — rows on each side,
 * ids on one side only, creation times that differ, content that differs, and table numbers. Content
 * is compared as canonical JSON with numbers as written (`2.0` and `2` differ, as they do to an
 * import). Prints counts only.
 *
 * - `tables`: the tables to compare; a name neither side holds stops the run (a typo never passes).
 * - `set: 'seed'`: the tables the seed carries — for an export taken after production's first deploy,
 *   whose crons have written tables the seed left empty.
 * - `set: 'refresh'`: after a refresh, the refresh's own ZIP (expected) against an export of dev taken
 *   right after the import (actual), over the tables the refresh ZIP lists. The ZIP holds production's
 *   rows already through the refresh's transforms, drops and cleaning, under dev's table numbers, so
 *   rows and numbers compare as they are and no production export is needed. An expected side that
 *   lists a table the refresh never writes is a full export, refused with what to compare instead.
 */

import { createHash } from 'node:crypto';
import { REFRESH_TABLES, SEED_TABLES } from '@skating/convex/tableRulings';
import { canonical, parseLossless } from './json';
import { parseTablesList, TABLES_ENTRY } from './snapshot';
import { Stop } from './stop';
import { entryChunks, linesOf, readZipDirectory, type ZipEntry } from './zip';

export interface TableComparison {
  rowsA: number;
  rowsB: number;
  onlyA: number;
  onlyB: number;
  creationDiffers: number;
  contentDiffers: number;
  numberA: number | null;
  numberB: number | null;
  equal: boolean;
}

interface Side {
  path: string;
  entries: Map<string, ZipEntry>;
  numbers: Map<string, number>;
}

async function openSide(path: string): Promise<Side> {
  const entries = new Map((await readZipDirectory(path)).map((e) => [e.name, e]));
  const numbers = new Map<string, number>();
  const list = entries.get(TABLES_ENTRY);
  if (list) {
    const parts: Buffer[] = [];
    for await (const c of entryChunks(path, list)) parts.push(c);
    for (const t of parseTablesList(
      Buffer.concat(parts).toString('utf8'),
      `${path} ${TABLES_ENTRY}`,
    )) {
      numbers.set(t.name, t.number);
    }
  }
  return { path, entries, numbers };
}

function tablesOf(side: Side): string[] {
  return [...side.entries.keys()]
    .filter((n) => n.endsWith('/documents.jsonl') && n !== TABLES_ENTRY && !n.startsWith('_'))
    .map((n) => n.slice(0, -'/documents.jsonl'.length));
}

function allTables(a: Side, b: Side): string[] {
  return [...new Set([...tablesOf(a), ...tablesOf(b)])];
}

/** The tables a named set compares: the seed's, or those the refresh ZIP lists. */
function chosenTables(expected: Side, set: 'seed' | 'refresh' | undefined): string[] | undefined {
  if (set === 'seed') return [...SEED_TABLES];
  if (set !== 'refresh') return undefined;
  const refreshes = new Set<string>(REFRESH_TABLES);
  const listed = [...expected.numbers.keys()];
  const foreign = [...new Set([...listed, ...tablesOf(expected)])]
    .filter((t) => !refreshes.has(t))
    .sort();
  if (listed.length === 0 || foreign.length > 0) {
    throw new Stop(
      `--refresh-set compares the refresh's own ZIP with dev, and ${expected.path} ${
        listed.length === 0
          ? 'has no tables list'
          : `holds ${foreign.length} table(s) a refresh never writes (${foreign.slice(0, 3).join(', ')}${foreign.length > 3 ? ', …' : ''})`
      }: it isn't one. After a refresh, give --expected the refresh's ZIP and --actual an export of dev taken right after its import. No production export is needed.`,
    );
  }
  return listed;
}

/** Compares `a` (expected) with `b` (actual). */
export async function verifyZips(
  aPath: string,
  bPath: string,
  options: { tables?: readonly string[]; set?: 'seed' | 'refresh' } = {},
): Promise<Map<string, TableComparison>> {
  const a = await openSide(aPath);
  const b = await openSide(bPath);
  const chosen = chosenTables(a, options.set);
  const names = [...(options.tables ?? chosen ?? allTables(a, b))].sort();
  const held = (side: Side, t: string) =>
    side.entries.has(`${t}/documents.jsonl`) || side.numbers.has(t);
  const absent = names.filter((t) => !held(a, t) && !held(b, t));
  if (absent.length > 0) throw new Stop(`neither export holds: ${absent.join(', ')}`);
  const out = new Map<string, TableComparison>();
  for (const table of names) {
    const fromA = new Map<string, { created: string; hash: string }>();
    let repeatsA = 0;
    for await (const r of rows(a, table)) {
      if (fromA.has(r.id)) repeatsA++;
      fromA.set(r.id, r);
    }
    if (repeatsA > 0) throw repeated(table, repeatsA, a.path);
    const c: TableComparison = {
      rowsA: fromA.size,
      rowsB: 0,
      onlyA: 0,
      onlyB: 0,
      creationDiffers: 0,
      contentDiffers: 0,
      numberA: a.numbers.get(table) ?? null,
      numberB: b.numbers.get(table) ?? null,
      equal: false,
    };
    const matched = new Set<string>();
    const seenB = new Set<string>();
    let repeatsB = 0;
    for await (const r of rows(b, table)) {
      if (seenB.has(r.id)) {
        repeatsB++;
        continue;
      }
      seenB.add(r.id);
      c.rowsB++;
      const expected = fromA.get(r.id);
      if (!expected) {
        c.onlyB++;
        continue;
      }
      matched.add(r.id);
      if (expected.created !== r.created) c.creationDiffers++;
      if (expected.hash !== r.hash) c.contentDiffers++;
    }
    if (repeatsB > 0) throw repeated(table, repeatsB, b.path);
    c.onlyA = fromA.size - matched.size;
    c.equal =
      c.rowsA === c.rowsB &&
      c.onlyA === 0 &&
      c.onlyB === 0 &&
      c.creationDiffers === 0 &&
      c.contentDiffers === 0 &&
      c.numberA === c.numberB;
    out.set(table, c);
  }
  return out;
}

/**
 * An id twice in one table: no export writes that, and comparing by id would hide it (the expected
 * side keeps one copy, and every copy on the actual side matches), so the file is refused. Counted,
 * not named, as every line verify prints is.
 */
function repeated(table: string, repeats: number, path: string): Stop {
  return new Stop(
    `${table}: ${repeats} row(s) repeat an id already in ${path}; a table holds each id once, so the files aren't compared`,
  );
}

async function* rows(
  side: Side,
  table: string,
): AsyncGenerator<{ id: string; created: string; hash: string }> {
  const entry = side.entries.get(`${table}/documents.jsonl`);
  if (!entry) return;
  for await (const line of linesOf(entryChunks(side.path, entry))) {
    const row = parseLossless(line, table);
    if (typeof row._id !== 'string') throw new Stop(`${table}: a row without an id`);
    const text = canonical(row);
    yield {
      id: row._id,
      created: canonical(row._creationTime),
      hash: createHash('sha256').update(text).digest('base64'),
    };
  }
}
