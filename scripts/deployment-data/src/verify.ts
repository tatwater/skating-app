/**
 * **Verify**: two exports compared table by table, as the rehearsal's `cmp` did — rows on each side,
 * ids on one side only, creation times that differ, content that differs, and table numbers. Content
 * is compared as canonical JSON with numbers as written (`2.0` and `2` differ, as they do to an
 * import). Prints counts only.
 *
 * - `tables`: the tables to compare; a name neither side holds stops the run (a typo never passes).
 * - `set: 'seed'`: the tables the seed carries — for an export taken after production's first deploy,
 *   whose crons have written tables the seed left empty.
 * - `set: 'refresh'`: the refresh set, with the expected side (production) through the refresh's
 *   transforms first, and an empty table's number not compared: the refresh lists an empty table under
 *   the target's own number, which may differ from production's and carries no row.
 */

import { createHash } from 'node:crypto';
import { REFRESH_TABLES, rulingOf, SEED_TABLES } from '@skating/convex/tableRulings';
import { canonical, parseLossless } from './json';
import { TRANSFORMS } from './rules';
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

/** Compares `a` (expected) with `b` (actual). */
export async function verifyZips(
  aPath: string,
  bPath: string,
  options: { tables?: readonly string[]; set?: 'seed' | 'refresh' } = {},
): Promise<Map<string, TableComparison>> {
  const a = await openSide(aPath);
  const b = await openSide(bPath);
  const refresh = options.set === 'refresh';
  const chosen =
    options.tables ??
    (options.set === undefined ? undefined : [...(refresh ? REFRESH_TABLES : SEED_TABLES)]);
  const names = chosen ? [...chosen].sort() : [...new Set([...tablesOf(a), ...tablesOf(b)])].sort();
  const held = (side: Side, t: string) =>
    side.entries.has(`${t}/documents.jsonl`) || side.numbers.has(t);
  const absent = names.filter((t) => !held(a, t) && !held(b, t));
  if (absent.length > 0) throw new Stop(`neither export holds: ${absent.join(', ')}`);
  const out = new Map<string, TableComparison>();
  for (const table of names) {
    const transform = refresh ? rulingOf(table)?.transform : undefined;
    const fromA = new Map<string, { created: string; hash: string }>();
    for await (const r of rows(a, table, transform?.on === 'both' ? transform.name : undefined)) {
      fromA.set(r.id, r);
    }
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
    for await (const r of rows(b, table, undefined)) {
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
    c.onlyA = fromA.size - matched.size;
    c.equal =
      c.onlyA === 0 &&
      c.onlyB === 0 &&
      c.creationDiffers === 0 &&
      c.contentDiffers === 0 &&
      (c.numberA === c.numberB || (refresh && c.rowsA === 0 && c.rowsB === 0));
    out.set(table, c);
  }
  return out;
}

async function* rows(
  side: Side,
  table: string,
  transform: keyof typeof TRANSFORMS | undefined,
): AsyncGenerator<{ id: string; created: string; hash: string }> {
  const entry = side.entries.get(`${table}/documents.jsonl`);
  if (!entry) return;
  for await (const line of linesOf(entryChunks(side.path, entry))) {
    const row = parseLossless(line, table);
    if (transform && TRANSFORMS[transform](row, null) === 'dropped') continue;
    if (typeof row._id !== 'string') throw new Stop(`${table}: a row without an id`);
    const text = canonical(row);
    yield {
      id: row._id,
      created: canonical(row._creationTime),
      hash: createHash('sha256').update(text).digest('base64'),
    };
  }
}
