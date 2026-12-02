/**
 * **Only the geo index's one writer writes `waterBodyGeoCells`** (the neighbor search's own index).
 *
 * The neighbor search reads a body's box from its geo rows and nothing else, and once the gate is set
 * it trusts them to hold every listed body whose box meets its own. `lib/geoCells.ts`' `syncGeoCells`
 * keeps them so, from the shape writer; a write anywhere else — an insert that skips the diff, a
 * patch of a box, a stray delete — would leave a body the search can't find, or one it finds where it
 * isn't, with nothing to say so until the drift repair passes.
 *
 * **How every write is found: by the compiler, as `mapRowWriters.test.ts` finds a body's.** A regex
 * sees an insert, which names its table, but not a patch or a delete, which take an id (`ctx.db.delete(
 * row._id)`) — and those are most of what a geo row's writer does. So the convex sources (and the
 * convex suite's fixtures under `test/`) are copied aside and type-checked against a probe of
 * `_generated/server.d.ts` in which a mutation's `ctx.db` cannot `insert`, `patch`, `replace` or
 * `delete` a `waterBodyGeoCells` document; each type error's enclosing top-level function must be in
 * {@link WRITERS}. A function the probe finds that isn't listed fails; so does an entry it no longer
 * finds, so the list never holds a hole.
 *
 * **What it can't see:** a write outside `packages/convex` (there is none: the scripts call
 * mutations). The convex suite's `afterEach` audit (`test.setup.ts`) and `geoIndex:auditGeoCells` check
 * the rows themselves.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const CONVEX_PKG = join(ROOT, 'packages/convex');

/** Every function that writes a geo row, by its path under `packages/convex` and its name, and why. */
const WRITERS: Record<string, string> = {
  'convex/lib/geoCells.ts:syncGeoCells': 'the one writer',
  // The seams' fixture, for the search's and the walker's tests until the writer landed. It goes at
  // integration, and this entry with it.
  'test/geoFixtures.ts:fillGeoCells': 'a test fixture, until integration',
  // Deletes of any table's rows by a generic id: never a geo row.
  'convex/accountDeletion.ts:erasePrivate':
    "a person's private rows by `Id<TableNames>` — never a geo row (bodies are bucket 2, anonymized)",
  'convex/inboxSeed.ts:Sweep':
    "the dev seed's sweep (`Sweep.delete`) by `Id<TableNames>`, which drains a fake body's rows by table — never a geo row by name",
};

/** The probe: a mutation's `ctx.db` that cannot write a geo row. */
const PROBE_SERVER = `/* eslint-disable */
import type {
  ActionBuilder, HttpActionBuilder, QueryBuilder, GenericActionCtx, GenericMutationCtx, GenericQueryCtx,
  GenericDatabaseReader, GenericDatabaseWriter, RegisteredMutation, PropertyValidators,
  ReturnValueForOptionalValidator, ArgsArrayForOptionalValidator, DefaultArgsForOptionalValidator,
  ArgsArrayToObject, DocumentByName, WithoutSystemFields,
} from "convex/server";
import type { GenericId, Validator } from "convex/values";
import type { DataModel, TableNames } from "./dataModel.js";
type NotGeoCell = Exclude<TableNames, "waterBodyGeoCells">;
type W = GenericDatabaseWriter<DataModel>;
export type DatabaseWriter = Omit<W, "patch" | "replace" | "insert" | "delete"> & {
  insert<T extends NotGeoCell>(table: T, value: WithoutSystemFields<DocumentByName<DataModel, T>>): Promise<GenericId<T>>;
  patch<T extends NotGeoCell>(id: GenericId<T>, value: Partial<DocumentByName<DataModel, T>>): Promise<void>;
  patch<T extends NotGeoCell>(table: T, id: GenericId<T>, value: Partial<DocumentByName<DataModel, T>>): Promise<void>;
  replace<T extends NotGeoCell>(id: GenericId<T>, value: any): Promise<void>;
  replace<T extends NotGeoCell>(table: T, id: GenericId<T>, value: any): Promise<void>;
  delete<T extends NotGeoCell>(id: GenericId<T>): Promise<void>;
  delete<T extends NotGeoCell>(table: T, id: GenericId<T>): Promise<void>;
};
export type MutationCtx = Omit<GenericMutationCtx<DataModel>, "db"> & { db: DatabaseWriter };
type MB<V extends "public" | "internal"> = <
  A extends PropertyValidators | Validator<any, "required", any> | void,
  R extends PropertyValidators | Validator<any, "required", any> | void,
  RV extends ReturnValueForOptionalValidator<R> = any,
  O extends ArgsArrayForOptionalValidator<A> = DefaultArgsForOptionalValidator<A>,
>(m: { args?: A; returns?: R; handler: (ctx: MutationCtx, ...args: O) => RV } | ((ctx: MutationCtx, ...args: O) => RV)) => RegisteredMutation<V, ArgsArrayToObject<O>, RV>;
export declare const query: QueryBuilder<DataModel, "public">;
export declare const internalQuery: QueryBuilder<DataModel, "internal">;
export declare const mutation: MB<"public">;
export declare const internalMutation: MB<"internal">;
export declare const action: ActionBuilder<DataModel, "public">;
export declare const internalAction: ActionBuilder<DataModel, "internal">;
export declare const httpAction: HttpActionBuilder;
export type QueryCtx = GenericQueryCtx<DataModel>;
export type ActionCtx = GenericActionCtx<DataModel>;
export type DatabaseReader = GenericDatabaseReader<DataModel>;
`;

const DECLARATION = /^(?:export )?(?:const|async function|function|class) (\w+)/gm;

/** The top-level declaration holding `offset`: its name. */
function enclosing(text: string, offset: number): string {
  const starts = [...text.matchAll(DECLARATION)].map((m) => ({ at: m.index ?? 0, name: m[1] }));
  return starts.filter((s) => s.at <= offset).pop()?.name ?? '';
}

/** The suite's fixtures: `test/`'s own modules (not its tests, nor its subfolders). */
const FIXTURES = readdirSync(join(CONVEX_PKG, 'test')).filter(
  (f) => f.endsWith('.ts') && !f.includes('.test.'),
);

/** The geo-row writes the probe finds, as `path:function` → the lines. */
function probeGeoWrites(): Map<string, number[]> {
  const dir = join(CONVEX_PKG, 'node_modules/.cache', `geoCellProbe-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    cpSync(join(CONVEX_PKG, 'convex'), join(dir, 'convex'), {
      recursive: true,
      filter: (src) => !src.endsWith('.test.ts'),
    });
    mkdirSync(join(dir, 'test'));
    for (const f of FIXTURES) cpSync(join(CONVEX_PKG, 'test', f), join(dir, 'test', f));
    writeFileSync(join(dir, 'convex/_generated/server.d.ts'), PROBE_SERVER);
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        extends: relative(dir, join(ROOT, 'tsconfig.base.json')),
        compilerOptions: { noEmit: true, types: ['node'] },
        include: ['convex', ...FIXTURES.map((f) => `test/${f}`)],
      }),
    );
    let out = '';
    try {
      execFileSync(join(ROOT, 'node_modules/.bin/tsc'), ['-p', dir, '--pretty', 'false'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      out = String((err as { stdout?: string }).stdout ?? '');
    }
    const found = new Map<string, number[]>();
    let current: { file: string; line: number; text: string } | null = null;
    const flush = () => {
      if (current === null || !/NotGeoCell|"waterBodyGeoCells"/.test(current.text)) return;
      const text = readFileSync(join(CONVEX_PKG, current.file), 'utf8');
      const offset = text
        .split('\n')
        .slice(0, current.line - 1)
        .join('\n').length;
      const key = `${current.file}:${enclosing(text, offset)}`;
      found.set(key, [...(found.get(key) ?? []), current.line]);
    };
    for (const line of out.split('\n')) {
      const m = line.match(
        /geoCellProbe-\d+\/((?:convex|test)\/.+?\.ts)\((\d+),\d+\): error TS\d+: (.*)$/,
      );
      if (m) {
        flush();
        current = { file: m[1] as string, line: Number(m[2]), text: m[3] as string };
      } else if (current !== null) {
        current.text += `\n${line}`;
      }
    }
    flush();
    return found;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('only the geo index’s one writer writes a geo row', () => {
  const found = probeGeoWrites();
  // The probe saw the writer it exists for, so a probe that stopped working cannot pass vacuously.
  expect(found.has('convex/lib/geoCells.ts:syncGeoCells')).toBe(true);
  const unlisted = [...found.keys()].filter((k) => !(k in WRITERS));
  expect(unlisted, 'geo-row writes outside the one writer').toEqual([]);
  const stale = Object.keys(WRITERS).filter((k) => !found.has(k));
  expect(stale, 'entries no geo-row write is found in').toEqual([]);
}, 600_000);
