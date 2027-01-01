/**
 * **Every write of a water body is one the type checker found, and each passes the map's one writer
 * or writes nothing the map draws** (B01-3x, D383).
 *
 * The skater map reads a body's `waterBodyMapRows` row and `waterBodyOutlines` rows, never the body.
 * They are written only by `lib/mapRows.ts`, from the shape writer (`syncWaterBodyCells`,
 * `syncWaterBodyShape*`, `transitionStanding`'s cell sync, a rename) or directly
 * (`syncWaterBodyMapRow`, `syncMapRowOfBody`). A write of a field the map draws — `name`, `type`, the
 * anchor (`interiorPoint`, `representativePoint`, `centroid`), `surfaceAreaSqM`, `maxDepthM`, `states`,
 * the standing fields (`removedAt`, `removalReason`, `publicAccess`, `dormant`, `reviewStatus`,
 * `dedupStatus`), the outline and box, or the prominence that moves a body's cells
 * (`displayScore`/`minVisibleZoom`) — that missed them would leave the map drawing a body as it was.
 *
 * **How every write is found: by the compiler, not a regex.** The convex sources are copied aside and
 * type-checked against a probe of `_generated/server.d.ts` in which a mutation's `ctx.db` cannot
 * `insert`, `patch`, `replace` or `delete` a `waterBodies` document at all. Every place the real code
 * does is then a type error — a write through a variable, a spread, a helper's parameter, a generic
 * `Id<TableNames>`, all of them — and each error's enclosing top-level function must be in
 * {@link WRITERS}: either it reaches the writer (its text calls one of {@link WRITER_CALLS}), or it is
 * listed with the fields it writes and why none is drawn. A function the probe finds that is in
 * neither list fails, so a new body write cannot land unseen; an entry the probe no longer finds fails
 * too, so the list never holds a hole.
 *
 * **What it can't see:** that a function's writer call is on the path its write takes (the convex
 * suite's `afterEach` audit, `auditMapRows` in `test.setup.ts`, checks that over every path the suite
 * drives), and a write outside `convex/` (there is none: the scripts call mutations). The drift repair
 * (`bodyGeo.repairDrift`) mends what both miss.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const ROOT = resolve(__dirname, '../../..');
const CONVEX_PKG = join(ROOT, 'packages/convex');
const CONVEX = join(CONVEX_PKG, 'convex');

/** The calls that reach the map's one writer. */
const WRITER_CALLS = [
  'syncWaterBodyCells(',
  'syncWaterBodyShape(',
  'syncWaterBodyShapeDiff(',
  'syncWaterBodyMapRow(',
  'syncMapRowOfBody(',
  'transitionStanding(',
  'renameShape(',
  'patchBody(',
];

/**
 * Every function that writes a body, by `file:function`. `'writer'`: it calls the writer. Otherwise
 * the fields it writes, none of which the map draws.
 */
const WRITERS: Record<string, 'writer' | string> = {
  // Through the writer.
  'corpusRequests.ts:admitCandidate': 'writer',
  'lib/standing.ts:transitionStanding': 'writer',
  'unmerge.ts:restoreBodies': 'writer',
  'waterBodies.ts:importCanonical': 'writer',
  'waterBodies.ts:backfillCells': 'writer',
  'waterBodies.ts:backfillRepresentativePoint': 'writer',
  'waterBodies.ts:createFromTrack': 'writer',
  'waterBodies.ts:moveDrawnReview': 'writer',
  'waterBodies.ts:mergeBodyInto': 'writer',
  'waterBodies.ts:setModeratorTownsImpl': 'writer',
  'waterBodies.ts:setClassImpl': 'writer',
  'waterBodies.ts:chooseDepthSourceImpl': 'writer',
  'waterBodies.ts:writeDepth': 'writer',
  'waterBodies.ts:setWaterBodyNameImpl': 'writer',
  'waterBodies.ts:applyDepthLadder': 'writer',
  'waterBodies.ts:resolveIncomingMergeDuplicates': 'writer',
  'waterBodies.ts:resolveCampaignDuplicates': 'writer',
  // Nothing the map draws.
  'accessPoints.ts:recomputeAccessKind': '`accessKind`',
  'corpusDuplicates.ts:redupBodiesImpl':
    '`dedupStatus` between the unmerged states (a merged body is no partner), its candidates and evidence: `standing` reads `dedupStatus` only as merged',
  'corpusTaskJobs.ts:stampPass': '`duplicateOf`',
  'lib/bayHolders.ts:measureBayImpl': '`bayHolders`, `bayHoldersFor`',
  'lib/bodySummary.ts:recomputeBodySummary':
    '`summary` — the patch every report, hazard and confirmation makes, which the map no longer reads',
  'lib/corpusTasks.ts:settleReason': '`reviewReasons`, `reviewReason`, `reviewSettled`',
  'lib/corpusTasks.ts:reaskOrphanOnReclass': '`reviewReasons`, `reviewReason`, `reviewSettled`',
  'lib/corpusTasks.ts:settlePair': '`reviewReasons`, `reviewReason`, `reviewSettled`',
  'lib/corpusTasks.ts:reopenDecided': '`reviewReasons`, `reviewReason`, `reviewSettled`',
  'postedAccess.ts:patchTarget': '`postedAccess` (the sign, not the verdict)',
  'unmerge.ts:restorePartners':
    "`dedupStatus` as it was before the merge (a partner's, never merged), candidates, evidence, `mergedIntoId`",
  'unmerge.ts:recomputeDerived': '`unmergeActionId`',
  'unmerge.ts:abandon': '`unmergeActionId`',
  'waterBodies.ts:writeDuplicateFlag':
    '`dedupStatus` to a suspicion (never merged: it returns first on a merged body), candidates, evidence',
  'waterBodies.ts:clearDuplicateFlag':
    '`dedupStatus` back to clean (never from merged), candidates',
  'waterBodies.ts:importReconciliation': '`nhdId`',
  'waterBodies.ts:writeSearchTextOne': '`searchText`',
  'waterBodies.ts:backfillWaterBodyKeys': '`waterBodyKey`',
  'waterBodies.ts:backfillCatalogIds': 'catalog ids (`osmId`, `nhdId`, `gnisId`, `threeDhpId`)',
  'waterBodies.ts:importElevations': 'elevation fields',
  'waterBodies.ts:retractElevations': 'elevation fields',
  'waterBodies.ts:importWindRoses': 'wind-rose fields',
  'waterBodies.ts:setAliasesImpl': '`moderatorAliases`, `searchText`',
  'waterBodies.ts:setReferenceLinksImpl': '`referenceLinks`',
  'waterBodies.ts:setSatelliteImageryImpl': '`satelliteImagery`',
  'waterBodies.ts:setWeatherSamplePointsImpl': '`weatherSamplePoints`',
  'waterBodies.ts:setIncludedByRequestImpl': '`includedByRequest`',
  // Deletes of any table's rows by a generic id: a body among them is unlisted first by its owner.
  'accountDeletion.ts:erasePrivate':
    "a person's private rows by `Id<TableNames>` — never a body (bodies are bucket 2, anonymized)",
  'inboxSeed.ts:Sweep':
    "the seed's sweep (`Sweep.delete`), which drops a fake body's map row and outlines with its cells",
};

/** The probe: a mutation's `ctx.db` that cannot write a body. */
const PROBE_SERVER = `/* eslint-disable */
import type {
  ActionBuilder, HttpActionBuilder, QueryBuilder, GenericActionCtx, GenericMutationCtx, GenericQueryCtx,
  GenericDatabaseReader, GenericDatabaseWriter, RegisteredMutation, PropertyValidators,
  ReturnValueForOptionalValidator, ArgsArrayForOptionalValidator, DefaultArgsForOptionalValidator,
  ArgsArrayToObject, DocumentByName, WithoutSystemFields,
} from "convex/server";
import type { GenericId, Validator } from "convex/values";
import type { DataModel, TableNames } from "./dataModel.js";
type NotWaterBody = Exclude<TableNames, "waterBodies">;
type W = GenericDatabaseWriter<DataModel>;
export type DatabaseWriter = Omit<W, "patch" | "replace" | "insert" | "delete"> & {
  insert<T extends NotWaterBody>(table: T, value: WithoutSystemFields<DocumentByName<DataModel, T>>): Promise<GenericId<T>>;
  patch<T extends NotWaterBody>(id: GenericId<T>, value: Partial<DocumentByName<DataModel, T>>): Promise<void>;
  patch<T extends NotWaterBody>(table: T, id: GenericId<T>, value: Partial<DocumentByName<DataModel, T>>): Promise<void>;
  replace<T extends NotWaterBody>(id: GenericId<T>, value: any): Promise<void>;
  replace<T extends NotWaterBody>(table: T, id: GenericId<T>, value: any): Promise<void>;
  delete<T extends NotWaterBody>(id: GenericId<T>): Promise<void>;
  delete<T extends NotWaterBody>(table: T, id: GenericId<T>): Promise<void>;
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

/** The top-level declaration holding `offset`: its name, and from its column-0 start to the next. */
function enclosing(text: string, offset: number): { name: string; body: string } {
  const starts = [...text.matchAll(DECLARATION)].map((m) => ({ at: m.index ?? 0, name: m[1] }));
  const from = starts.filter((s) => s.at <= offset).pop() ?? { at: 0, name: '' };
  const to = starts.find((s) => s.at > offset)?.at ?? text.length;
  return { name: from.name ?? '', body: text.slice(from.at, to) };
}

/** The body writes the probe finds, as `file:function` → the lines. */
function probeBodyWrites(): Map<string, number[]> {
  const dir = join(CONVEX_PKG, 'node_modules/.cache', `mapRowProbe-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    cpSync(CONVEX, join(dir, 'convex'), {
      recursive: true,
      filter: (src) => !src.endsWith('.test.ts'),
    });
    writeFileSync(join(dir, 'convex/_generated/server.d.ts'), PROBE_SERVER);
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        extends: relative(dir, join(ROOT, 'tsconfig.base.json')),
        compilerOptions: { noEmit: true, types: ['node'] },
        include: ['convex'],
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
    const texts = new Map<string, string>();
    let current: { file: string; line: number; text: string } | null = null;
    const flush = () => {
      if (current === null || !/NotWaterBody|"waterBodies"/.test(current.text)) return;
      const file = current.file;
      const text = texts.get(file) ?? readFileSync(join(CONVEX, file), 'utf8');
      texts.set(file, text);
      const lines = text.split('\n');
      const offset = lines.slice(0, current.line - 1).join('\n').length;
      const key = `${file}:${enclosing(text, offset).name}`;
      found.set(key, [...(found.get(key) ?? []), current.line]);
    };
    for (const line of out.split('\n')) {
      const m = line.match(/mapRowProbe-\d+\/convex\/(.+?\.ts)\((\d+),\d+\): error TS\d+: (.*)$/);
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

test('every write of a body the compiler finds reaches the map writer, or writes nothing it draws', () => {
  const found = probeBodyWrites();
  // The probe saw the writes it exists for — an import, a drawing, a standing change, a merge, a
  // summary — so a probe that stopped working cannot pass vacuously.
  for (const key of [
    'waterBodies.ts:importCanonical',
    'waterBodies.ts:createFromTrack',
    'lib/standing.ts:transitionStanding',
    'waterBodies.ts:mergeBodyInto',
    'lib/bodySummary.ts:recomputeBodySummary',
  ]) {
    expect(found.has(key), key).toBe(true);
  }
  const unlisted = [...found.keys()].filter((k) => !(k in WRITERS));
  expect(unlisted, 'body writes the inventory does not name').toEqual([]);
  const stale = Object.keys(WRITERS).filter((k) => !found.has(k));
  expect(stale, 'inventory entries no body write is found in').toEqual([]);
  const missed = Object.entries(WRITERS)
    .filter(([, why]) => why === 'writer')
    .filter(([key]) => {
      const [file, fn] = key.split(':') as [string, string];
      const text = readFileSync(join(CONVEX, file), 'utf8');
      const at = [...text.matchAll(DECLARATION)].find((m) => m[1] === fn)?.index ?? -1;
      const { body } = enclosing(text, at);
      return !WRITER_CALLS.some((call) => body.includes(call));
    });
  expect(missed, 'functions listed as reaching the writer that call none of it').toEqual([]);
}, 180_000);
