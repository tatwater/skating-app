/**
 * Test fixtures: snapshot ZIPs laid out as `convex export` lays them out (proven against a real
 * export on a local backend; see the README), built from rows given as objects or as raw lines.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import schema from '@skating/convex/schema';
import { taskCountKeysOf } from '@skating/convex/taskCounts';
import fc from 'fast-check';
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

/** What the reference properties draw for each body: rows about it that name other bodies deeper in. */
export const drawnReferences = fc.record({
  neighbors: fc.array(fc.nat(7), { maxLength: 3 }),
  pair: fc.option(fc.nat(7), { nil: null }),
  candidates: fc.array(fc.nat(7), { maxLength: 3 }),
  placed: fc.boolean(),
  duplicates: fc.array(fc.nat(7), { maxLength: 2 }),
  holders: fc.array(fc.nat(7), { maxLength: 2 }),
  skip: fc.boolean(),
});
export type DrawnReferences = typeof drawnReferences extends fc.Arbitrary<infer T> ? T : never;

/**
 * The fields of body `i` and the rows about it that name other bodies (`bodies`, drawn by index): a
 * neighbor link and the facts listing them, an open duplicate pair, a place name with candidates, a
 * duplicate flag, bay holders and a mark box. Rows numbered from `n`.
 */
export function referencesAbout(
  bodies: readonly string[],
  i: number,
  refs: DrawnReferences,
  n: number,
): { body: Record<string, unknown>; rows: Record<string, Record<string, unknown>[]> } {
  const self = bodies[i] as string;
  const pick = (j: number) => bodies[j % bodies.length] as string;
  const box = { minLat: 1, minLng: 2, maxLat: 3, maxLng: 4 };
  const duplicates = refs.duplicates.map(pick);
  return {
    body: {
      ...(duplicates.length > 0
        ? {
            duplicateCandidateIds: duplicates,
            dedupEvidence: duplicates.map((otherId) => ({ otherId, reason: 'create-overlap' })),
          }
        : {}),
      ...(refs.holders.length > 0
        ? { bayHolders: refs.holders.map((j) => ({ waterBodyId: pick(j), share: 0.5 })) }
        : {}),
    },
    rows: {
      bodyGeoLinks: refs.neighbors.map((j, k) =>
        row('bodyGeoLinks', n + k, { waterBodyId: self, neighborId: pick(j), neighborStamp: 's' }),
      ),
      bodyGeoFacts: [
        row('bodyGeoFacts', n, {
          waterBodyId: self,
          neighbors: refs.neighbors.map((j) => ({ waterBodyId: pick(j), name: 'n', ring: [] })),
        }),
      ],
      corpusTasks:
        refs.pair === null
          ? []
          : [
              row('corpusTasks', n, {
                kind: 'reason',
                lane: 'duplicates',
                facet: 'suspected',
                status: 'open',
                waterBodyId: self,
                pairedWaterBodyId: pick(refs.pair),
              }),
            ],
      corpusPlaceNames: [
        row('corpusPlaceNames', n, {
          name: `Place ${n}`,
          status: refs.placed ? 'placed' : 'open',
          ...(refs.candidates.length > 0
            ? {
                candidateBodyIds: refs.candidates.map(pick),
                candidateLabels: refs.candidates.map((j) => `Lake ${j}`),
              }
            : {}),
        }),
      ],
      bodyGeoMarkQueue: refs.skip
        ? [row('bodyGeoMarkQueue', n, { all: [{ ...box, skip: self }] })]
        : [],
    },
  };
}

/** The Corpus queue's count rows for these tasks and place names, as their writer keeps them. */
export function taskCountRows(
  tasks: readonly Record<string, unknown>[],
  names: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const tally = new Map<string, number>();
  const add = (keys: string[]) => {
    for (const k of keys) tally.set(k, (tally.get(k) ?? 0) + 1);
  };
  for (const t of tasks) add(taskCountKeysOf('corpusTasks', t as never));
  for (const p of names) add(taskCountKeysOf('corpusPlaceNames', p as never));
  return [...tally].map(([key, count], k) =>
    row('corpusTaskCounts', k + 1, { key, count: float(`${count}.0`) }),
  );
}
