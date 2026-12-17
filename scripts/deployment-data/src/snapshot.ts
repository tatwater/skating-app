/**
 * A Convex snapshot ZIP, read as the layout `convex export` writes (seen on CLI 1.50.0 and the local
 * backend of 2026-12-17, and on dev's export of 2026-12-15). Convex calls the layout undocumented, so
 * anything else stops the run, naming the entry:
 *
 * - `README.md` (copied, never read);
 * - `_tables/documents.jsonl`: one `{"name":…,"id":…}` line per table, name to table number;
 * - for each listed table, `<table>/documents.jsonl` (its rows, one JSON object a line) and
 *   `<table>/generated_schema.jsonl`, which must be the one line `"uniform"` — the encoding this
 *   filter reads (a float `2.0`, an int64 `2`, `{"$bytes":…}`);
 * - nothing under `_components/` (dead components are deleted on dev before the snapshot, §3.2) or
 *   `_storage/` (the snapshot is exported without file storage).
 */

import { Stop } from './stop';
import { entryChunks, linesOf, readZipDirectory, type ZipEntry } from './zip';

export const TABLES_ENTRY = '_tables/documents.jsonl';
export const UNIFORM_SCHEMA = '"uniform"\n';

export interface ListedTable {
  name: string;
  number: number;
}

export interface Snapshot {
  path: string;
  entries: Map<string, ZipEntry>;
  /** In the snapshot's own order. */
  tables: ListedTable[];
}

const TABLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

async function readSmall(path: string, entry: ZipEntry): Promise<string> {
  if (entry.size > 64 * 1024 * 1024) throw new Stop(`layout: ${entry.name} is unexpectedly large`);
  const parts: Buffer[] = [];
  for await (const chunk of entryChunks(path, entry)) parts.push(chunk);
  return Buffer.concat(parts).toString('utf8');
}

/** Parses a `_tables/documents.jsonl`, stopping on any line that isn't exactly a name and a number. */
export function parseTablesList(text: string, where: string): ListedTable[] {
  const out: ListedTable[] = [];
  const names = new Set<string>();
  const numbers = new Set<number>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Stop(`layout: ${where} has a line that isn't JSON`);
    }
    const v = value as { name?: unknown; id?: unknown };
    const keys = value !== null && typeof value === 'object' ? Object.keys(value).sort() : [];
    if (
      keys.join(',') !== 'id,name' ||
      typeof v.name !== 'string' ||
      !TABLE_NAME.test(v.name) ||
      typeof v.id !== 'number' ||
      !Number.isInteger(v.id) ||
      v.id <= 0
    ) {
      throw new Stop(`layout: ${where} has a line that isn't a table name and number`);
    }
    if (names.has(v.name)) throw new Stop(`layout: ${where} lists ${v.name} twice`);
    if (numbers.has(v.id)) throw new Stop(`layout: ${where} gives number ${v.id} twice`);
    names.add(v.name);
    numbers.add(v.id);
    out.push({ name: v.name, number: v.id });
  }
  return out;
}

/** Opens a snapshot and checks its layout; reads no rows. */
export async function openSnapshot(path: string): Promise<Snapshot> {
  const list = await readZipDirectory(path);
  const entries = new Map<string, ZipEntry>();
  for (const e of list) {
    if (e.name.endsWith('/') && e.size === 0) continue;
    if (entries.has(e.name)) throw new Stop(`layout: ${e.name} appears twice`);
    entries.set(e.name, e);
  }
  const tablesEntry = entries.get(TABLES_ENTRY);
  if (!tablesEntry) throw new Stop(`layout: no ${TABLES_ENTRY}`);
  const tables = parseTablesList(await readSmall(path, tablesEntry), TABLES_ENTRY);
  const listed = new Set(tables.map((t) => t.name));
  for (const name of entries.keys()) {
    if (name === 'README.md' || name === TABLES_ENTRY) continue;
    if (name.startsWith('_components/')) {
      throw new Stop('layout: the snapshot holds component tables; delete dead components first');
    }
    if (name.startsWith('_storage/')) {
      throw new Stop('layout: the snapshot holds file storage; export without it');
    }
    const [table, file, ...more] = name.split('/');
    const known = file === 'documents.jsonl' || file === 'generated_schema.jsonl';
    if (more.length > 0 || !known || !listed.has(table as string)) {
      throw new Stop(`layout: an entry this filter doesn't know: ${name}`);
    }
  }
  for (const { name } of tables) {
    if (!entries.has(`${name}/documents.jsonl`)) throw new Stop(`layout: ${name} has no documents`);
    const schema = entries.get(`${name}/generated_schema.jsonl`);
    if (!schema) throw new Stop(`layout: ${name} has no generated schema`);
    if ((await readSmall(path, schema)) !== UNIFORM_SCHEMA) {
      throw new Stop(`layout: ${name}'s generated schema isn't the uniform one this filter reads`);
    }
  }
  return { path, entries, tables };
}

/** A small entry's text (the README). */
export function entryText(snapshot: Snapshot, name: string): Promise<string> {
  const entry = snapshot.entries.get(name);
  if (!entry) throw new Stop(`layout: no ${name}`);
  return readSmall(snapshot.path, entry);
}

/** A table's rows as lines of text, streamed. */
export function rowsOf(snapshot: Snapshot, table: string): AsyncGenerator<string> {
  const entry = snapshot.entries.get(`${table}/documents.jsonl`);
  if (!entry) throw new Stop(`layout: ${table} has no documents`);
  return linesOf(entryChunks(snapshot.path, entry));
}
