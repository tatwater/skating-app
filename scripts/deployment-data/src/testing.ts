/**
 * Test fixtures: snapshot ZIPs laid out as `convex export` lays them out (proven against a real
 * export on a local backend; see the README), built from rows given as objects or as raw lines.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import schema from '@skating/convex/schema';
import { encodeId } from './ids';
import { TABLES_ENTRY, UNIFORM_SCHEMA } from './snapshot';
import { ZipWriter } from './zip';

/** Every schema table, numbered from 10001 in name order, as a fresh deployment would. */
export const SCHEMA_TABLES: readonly string[] = Object.keys(schema.tables).sort();
export const NUMBERS: ReadonlyMap<string, number> = new Map(
  SCHEMA_TABLES.map((t, i) => [t, 10_001 + i]),
);

/** A deterministic id for row `n` of `table`. */
export function idOf(table: string, n: number): string {
  const number = NUMBERS.get(table);
  if (number === undefined) throw new Error(`no such table ${table}`);
  const internal = new Uint8Array(16);
  new DataView(internal.buffer).setUint32(0, n);
  internal[15] = 7;
  return encodeId(number, internal);
}

let clock = 1_765_000_000_000;
/** A row of `table` with its system fields. */
export function row(
  table: string,
  n: number,
  fields: Record<string, unknown> = {},
): Record<string, unknown> {
  clock += 1;
  return { _creationTime: clock + 0.5, _id: idOf(table, n), ...fields };
}

const FLOAT_MARK = /"@@float:(-?[0-9]+\.[0-9]+)@@"/g;
/** A float as the export writes one, `2.0`: in a row object, written without its quotes. */
export function float(lexeme: string): string {
  return `@@float:${lexeme}@@`;
}

export interface SnapshotSpec {
  /** Rows per table: objects (written with `JSON.stringify`) or raw lines. */
  rows?: Record<string, readonly (Record<string, unknown> | string)[]>;
  /** The tables listed; every schema table by default. */
  tables?: readonly string[];
  numbers?: ReadonlyMap<string, number>;
  /** More entries, written as given. */
  extra?: Record<string, string>;
  /** Entries to leave out. */
  omit?: readonly string[];
  /** A generated schema other than the uniform one. */
  schemaText?: string;
}

/** Writes a snapshot ZIP. */
export async function writeSnapshot(path: string, spec: SnapshotSpec = {}): Promise<string> {
  const out = await ZipWriter.create(path);
  const tables = spec.tables ?? SCHEMA_TABLES;
  const numbers = spec.numbers ?? NUMBERS;
  const omit = new Set(spec.omit ?? []);
  const add = async (name: string, text: string) => {
    if (!omit.has(name)) await out.add(name, text);
  };
  await add('README.md', 'a snapshot for a test\n');
  for (const t of tables) {
    const lines = (spec.rows?.[t] ?? []).map((r) =>
      typeof r === 'string' ? r : JSON.stringify(r).replace(FLOAT_MARK, '$1'),
    );
    await add(`${t}/documents.jsonl`, lines.map((l) => `${l}\n`).join(''));
    await add(`${t}/generated_schema.jsonl`, spec.schemaText ?? UNIFORM_SCHEMA);
  }
  for (const [name, text] of Object.entries(spec.extra ?? {})) await add(name, text);
  await add(
    TABLES_ENTRY,
    tables.map((t) => `${JSON.stringify({ name: t, id: numbers.get(t) ?? 99_999 })}\n`).join(''),
  );
  await out.finish();
  return path;
}

/** A temporary folder for one test file, removed by the returned cleanup. */
export async function tempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'deployment-data-test-'));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** A Bodies library row (`bodyLibraryRows`) of a plain listed body, under one scope. */
export function libraryRow(
  n: number,
  waterBodyId: string,
  scope: string,
  bodyClass: string,
): Record<string, unknown> {
  return row('bodyLibraryRows', n, {
    waterBodyId,
    scope,
    lane: 'catalog',
    standing: 'listed',
    name: 'Pond',
    nameKey: 'pond',
    aliases: [],
    searchText: 'pond',
    bodyClass,
    classKey: bodyClass,
    states: ['VT'],
    outline: 'polygon',
    hasPutIns: false,
    reports: 0,
    everReported: false,
    completeHave: 0,
    completeOf: 6,
    curated: false,
    asks: 0,
    intake: false,
    awaitingEnrichment: false,
    missing: [],
  });
}
