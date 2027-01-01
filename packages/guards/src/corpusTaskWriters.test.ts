/**
 * **Every write of a Corpus task's source calls the one writer** (B01-7a). The Corpus lanes read
 * stored tasks (`corpusTasks`), kept by `lib/corpusTasks.ts` beside every write that changes a body's
 * questions. A write that skips it leaves a task open on a question a campaign dropped, or a raised
 * question in no lane — until the slow drift repair finds it.
 *
 * This lint reads the convex sources with their comments blanked, finds every such write by its
 * literal —
 *
 * - an `insert(…)`, `patch(…)` or `replace(…)` whose text names `reviewReasons`, `reviewReason` or
 *   `reviewSettled`, and every `...mergeFields(` spread (the import's: it carries all three);
 * - a `patch(…)` or `replace(…)` whose text names `nameClaims`, `moderatorAliases` or one of a body's
 *   ids (`waterBodyKey`, `osmId`, `nhdId`, `threeDhpId`, `gnisId`): what a name conflict's tab and
 *   every task's search text are read from (an insert is a new body, whose reasons the first clause
 *   sees);
 * - (B01-7b) a `patch(…)` or `replace(…)` whose text names a duplicate flag or an orphan bay's
 *   holders (`dedupStatus`, `duplicateCandidateIds`, `dedupEvidence`, `duplicateOf`, `bayHolders`),
 *   and an `insert(…)` naming any but `dedupStatus` (every body is born `clean`): what a pair task
 *   and a bay's tab are read from;
 * - a delete of a `waterBodies` row: a `db.delete(` or a `.delete('waterBodies'` in a function that
 *   names the `'waterBodies'` table by its literal (a type argument, `Doc<'waterBodies'>`, doesn't
 *   count) —
 *
 * and holds each one's enclosing top-level function to calling an entry point of `lib/corpusTasks`
 * (`syncBodyTasks`, `leaveBodyTasks`, `leaveTask`, `settleReason`, `reopenTask`), found in the
 * function's text with comments **and strings** blanked, so a mention in either never counts. The
 * functions making them are exactly the inventories below — the writers, and the deletes named one
 * by one as not of a body — so a new one fails until it is read.
 *
 * **What it can't see:** a write whose fields arrive through a variable built elsewhere
 * (`patch(id, fields)` with no `mergeFields(` in the function); a body's merge, removal or restore,
 * which end or revive its questions through `mergedIntoId`, `removedAt` and `dedupStatus` rather
 * than the reason fields; a function nested inside another's body, judged by its top-level function's
 * text. Those found by reading are hooked, each with its test (`corpusTaskHooks.test.ts`):
 * `mergeBodyInto`, `unmerge.ts`' `restoreBodies` (the loser's reasons, and the survivor's aliases,
 * which it patches through a variable), `removeBodyImpl`, `restoreBodyImpl`; and B01-7b's flag
 * writers that patch through a variable (`corpusPairTasks.test.ts`, `corpusDuplicates.test.ts`,
 * `corpusDuplicateHooks.test.ts`): `waterBodies.ts`' `writeDuplicateFlag` (every flagging path's one
 * shape) and `clearDuplicateFlag`. The drift
 * repair (`corpusTaskJobs:repair`, the open tasks and a lap over every body with a reason) is the net
 * for anything else.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const CONVEX = resolve(__dirname, '../../convex/convex');

/** Every function that writes a task's source fields, by `file#function` — each calls the writer. */
const SOURCE_WRITERS: Record<string, string> = {
  'waterBodies.ts#importCanonical':
    'the import: reasons asserted, dropped, held or asked again (D306), insert and patch',
  'waterBodies.ts#setWaterBodyNameImpl':
    'a moderator’s name pick or clear: the shown name and its claims, a name conflict’s tab',
  'waterBodies.ts#setAliasesImpl': 'a moderator’s aliases: names a task’s search text carries',
  'waterBodies.ts#mergeBodyInto':
    'the merge: the loser’s tasks leave, the survivor’s carry the aliases it took',
  'waterBodies.ts#importReconciliation': 'an NHD id written: an id a task’s search text carries',
  'waterBodies.ts#backfillWaterBodyKeys': 'a key minted: an id a task’s search text carries',
  // B01-7b: the duplicate flags a pair task is read from.
  'waterBodies.ts#createFromTrack':
    'D36’s drawing, flagged at birth: a pair’s lister (in review: none yet)',
  'waterBodies.ts#resolveIncomingMergeDuplicates':
    'a loser’s flags cleared before its delete (its tasks leave `deleted`)',
  'corpusDuplicates.ts#redupBodiesImpl':
    '*Not duplicates* undone: both flags back, the pair reopened',
  'corpusTaskJobs.ts#stampPass': 'the partner backfill: each half’s `duplicateOf`, then the flags',
  'unmerge.ts#restorePartners': 'a partner’s flag put back by the unmerge: its pairs come back',
  // B01-7b: the orphan bay's holders, which its tab is read from.
  'lib/bayHolders.ts#measureBayImpl':
    'an orphan bay’s holders measured (`bayHolders`, `bayHoldersFor`): its tab moves off not recorded',
};

/** Functions that delete a `waterBodies` row: each calls the writer… */
const DELETE_WRITERS: Record<string, string> = {
  'waterBodies.ts#resolveIncomingMergeDuplicates':
    'a loser the import declined, deleted (its tasks leave `deleted`)',
  'waterBodies.ts#resolveCampaignDuplicates':
    'a duplicate the campaign did not re-affirm, deleted (its tasks leave `deleted`)',
  // A seed person's drawing (dev only, `inboxSeed:clear`): an approved drawing can stand in a pair
  // (B01-7b), so its tasks are dropped with it and the counts moved.
  'inboxSeed.ts#dropDrawnBody': 'a seed person’s drawn body, its tasks dropped (`dropBodyTasks`)',
};
/** …or deletes something else beside a body read, named here with why. */
const DELETE_NOT_BODIES: Record<string, string> = {
  'bodyGeo.ts#store': 'deletes a geometry fact row, not the body',
  'waterBodyFavorites.ts#toggle': 'deletes a favorite, not the body',
};

const ENTRY = /\b(syncBodyTasks|leaveBodyTasks|leaveTask|settleReason|reopenTask|dropBodyTasks)\(/;
const SOURCE_FIELD = /\b(reviewReasons|reviewReason|reviewSettled)\b/;
/** A body's names and ids, which a task's tab and search text are read from: on a patch or replace. */
const NAME_FIELD = /\b(nameClaims|moderatorAliases|waterBodyKey|osmId|nhdId|threeDhpId|gnisId)\b/;
/**
 * A body's duplicate flags and its orphan bay's holders (B01-7b): what a pair task and a bay's tab
 * are read from — on a patch or replace, and on an insert that flags (a new body flagged at birth,
 * D36's drawing, is a pair's lister from its first write; every body is inserted `clean`, which asks
 * nothing).
 */
const FLAG_FIELD = /\b(dedupStatus|duplicateCandidateIds|dedupEvidence|duplicateOf|bayHolders)\b/;
const BIRTH_FLAG_FIELD = /\b(duplicateCandidateIds|dedupEvidence|duplicateOf|bayHolders)\b/;
const BODY_TABLE = /(?<!(?:Doc|Id|TableNames)<)'waterBodies'/;
const BODY_DELETE = /\bdb\.delete\(|\.delete\('waterBodies'/;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '_generated' ? [] : sources(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

/** The text of the call opened at `start` (its first `(`), to its matching `)`. */
function callAt(text: string, start: number): string {
  let depth = 0;
  for (let i = text.indexOf('(', start); i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

/** Where each function starts: a top-level declaration (a Convex function is a top-level `const`). */
const DECL = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*[:=]/gm;

type Fn = { name: string; start: number; end: number };

function functionsOf(text: string): Fn[] {
  const starts = [...text.matchAll(DECL)].map((m) => ({
    name: m[1] ?? m[2] ?? '?',
    start: m.index,
  }));
  return starts.map((s, i) => ({ ...s, end: starts[i + 1]?.start ?? text.length }));
}

/** The function a position sits in: the last one starting at or before it. */
function enclosing(fns: readonly Fn[], at: number): Fn | undefined {
  let found: Fn | undefined;
  for (const f of fns) if (f.start <= at) found = f;
  return found;
}

/**
 * The source with its comments blanked (and, with `strings`, its string literals' contents too),
 * every offset kept — so a match is never a comment, and a hook mentioned only in one never counts.
 */
function blanked(source: string, strings: boolean): string {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g,
    (m, quote: string | undefined) =>
      quote
        ? strings
          ? `${quote}${' '.repeat(m.length - 2)}${quote}`
          : m
        : m.replace(/[^\n]/g, ' '),
  );
}

/** Each `file#function` writing a source (or deleting a body), and whether it calls the writer. */
function scanText(
  where: string,
  raw: string,
  writes: Map<string, boolean>,
  deletes: Map<string, boolean>,
): void {
  const text = blanked(raw, false);
  const bare = blanked(raw, true);
  const fns = functionsOf(text);
  const callsWriter = (fn: Fn | undefined) =>
    fn ? ENTRY.test(bare.slice(fn.start, fn.end)) : false;
  for (const m of text.matchAll(/\b(insert|patch|replace)\(|\.\.\.mergeFields\(/g)) {
    if (!m[0].startsWith('...')) {
      const call = callAt(text, m.index);
      const names = m[1] !== 'insert' && NAME_FIELD.test(call);
      const flags = (m[1] === 'insert' ? BIRTH_FLAG_FIELD : FLAG_FIELD).test(call);
      if (!SOURCE_FIELD.test(call) && !names && !flags) continue;
    }
    const fn = enclosing(fns, m.index);
    const key = `${where}#${fn?.name ?? '?'}`;
    writes.set(key, (writes.get(key) ?? true) && callsWriter(fn));
  }
  for (const fn of fns) {
    const body = text.slice(fn.start, fn.end);
    if (BODY_TABLE.test(body) && BODY_DELETE.test(body)) {
      deletes.set(`${where}#${fn.name}`, callsWriter(fn));
    }
  }
}

/**
 * **A body's score, which every task ranks by** (B01-7b): a task's `rankKey` is its body's
 * `displayScore`, so a function that writes one — a call to `lib/scoring`'s `scoreFields(` or
 * `rescoreKeepingRichness(`, or a `patch(`/`insert(` naming `displayScore` — keeps its open tasks'
 * rank true: it calls the writer, or `rankFollowsScore(` for a body whose score moved. The
 * functions are exactly {@link SCORE_WRITERS} (each calls one) and {@link SCORE_NOT_TASKS} (each
 * named with why it can't move a task's rank).
 */
const SCORE_WRITE =
  /\b(?:scoreFields|rescoreKeepingRichness)\(|\b(?:patch|insert)\([^)]*\bdisplayScore\b/;
const SCORE_ENTRY =
  /\b(syncBodyTasks|leaveBodyTasks|leaveTask|settleReason|reopenTask|rankFollowsScore)\(/;

/** Functions that write a body's score, each keeping its tasks' rank true. */
const SCORE_WRITERS: Record<string, string> = {
  'waterBodies.ts#importCanonical':
    'the import: insert and patch, the patch carrying the stored richness; its sync re-ranks',
  'waterBodies.ts#backfillCells':
    'the richness term restored: a body whose score moved re-ranks its tasks (`rankFollowsScore`)',
  'waterBodies.ts#createFromTrack':
    'a drawing scored at birth: its sync files (and ranks) its tasks',
  'lib/standing.ts#transitionStanding':
    'every standing change and boost re-scores with fresh richness: `rankFollowsScore`',
};
/** Functions that write a score no task ranks by, named with why. */
const SCORE_NOT_TASKS: Record<string, string> = {
  'lib/scoring.ts#scoreFields': 'the scorer itself',
  'lib/scoring.ts#rescoreKeepingRichness': 'the scorer itself',
  'lib/scoring.ts#zoomSortKey': 'reads a score to sort cells; writes nothing',
  'corpusRequests.ts#admitCandidate':
    'a new body admitted from a catalog candidate: born with no reason and no flag, so no task',
  'subAreas.ts#scoreFields': 'a sub-area’s own score (its local scorer), never a body’s',
  'subAreas.ts#deriveSubAreaFields': 'a sub-area’s derived fields',
  'subAreas.ts#setSubAreaCuratedBoostImpl': 'a sub-area’s boost',
  'subAreas.ts#importSeed': 'a sub-area seeded under its lake',
};

function scoreWriters(root: string): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const p of sources(root)) {
    const where = relative(root, p);
    if (where === 'lib/corpusTasks.ts') continue;
    const raw = readFileSync(p, 'utf8');
    const text = blanked(raw, false);
    const bare = blanked(raw, true);
    for (const fn of functionsOf(text)) {
      const body = text.slice(fn.start, fn.end);
      if (!SCORE_WRITE.test(body)) continue;
      out.set(`${where}#${fn.name}`, SCORE_ENTRY.test(bare.slice(fn.start, fn.end)));
    }
  }
  return out;
}

test('every writer of a body’s score keeps its tasks’ rank true, and the writers are the inventory', () => {
  const found = scoreWriters(CONVEX);
  expect([...found.keys()].sort()).toEqual(
    [...Object.keys(SCORE_WRITERS), ...Object.keys(SCORE_NOT_TASKS)].sort(),
  );
  expect(Object.keys(SCORE_WRITERS).filter((k) => found.get(k) !== true)).toEqual([]);
});

function scan(root: string): { writes: Map<string, boolean>; deletes: Map<string, boolean> } {
  const writes = new Map<string, boolean>();
  const deletes = new Map<string, boolean>();
  for (const p of sources(root)) {
    const where = relative(root, p);
    if (where === 'lib/corpusTasks.ts') continue; // the writer itself
    scanText(where, readFileSync(p, 'utf8'), writes, deletes);
  }
  return { writes, deletes };
}

test('every write of a Corpus task’s source calls the one writer, and the writers are the inventory', () => {
  const { writes, deletes } = scan(CONVEX);
  expect([...writes.keys()].sort()).toEqual(Object.keys(SOURCE_WRITERS).sort());
  expect([...writes.entries()].filter(([, calls]) => !calls).map(([k]) => k)).toEqual([]);
  expect([...deletes.keys()].sort()).toEqual(
    [...Object.keys(DELETE_WRITERS), ...Object.keys(DELETE_NOT_BODIES)].sort(),
  );
  expect(Object.keys(DELETE_WRITERS).filter((k) => deletes.get(k) !== true)).toEqual([]);
});

test('the lint sees a writer that skips the hook, a spread of mergeFields, a rename, and a body deleted', () => {
  const text = [
    'export const sneaky = mutation({',
    '  handler: async (ctx, { id }) => {',
    '    await ctx.db.patch(id, { reviewReasons: undefined, reviewReason: undefined });',
    '  },',
    '});',
    'export const spread = mutation({',
    '  handler: async (ctx, { id, item }) => {',
    '    await ctx.db.patch(id, { ...mergeFields(item) });',
    '  },',
    '});',
    'export const rename = mutation({',
    '  handler: async (ctx, { id }) => {',
    "    await ctx.db.patch(id, { name: 'Mud Pond', nameClaims: [] });",
    '  },',
    '});',
    'export const drawn = mutation({',
    '  handler: async (ctx) => {',
    "    await ctx.db.insert('waterBodies', { name: 'Mud Pond', nameClaims: [] });",
    '  },',
    '});',
    'export const drop = mutation({',
    "  handler: async (ctx, { id }: { id: Id<'waterBodies'> }) => {",
    "    const row = await ctx.db.query('waterBodies').first();",
    '    if (row) await ctx.db.delete(row._id);',
    '  },',
    '});',
    "function typed(row: Doc<'waterBodies'>, ctx: MutationCtx) {",
    '  return ctx.db.delete(row._id);',
    '}',
  ].join('\n');
  const writes = new Map<string, boolean>();
  const deletes = new Map<string, boolean>();
  scanText('x.ts', text, writes, deletes);
  // A rename's patch is a writer; a new body's insert names no reason, so it asks nothing yet.
  expect(Object.fromEntries(writes)).toEqual({
    'x.ts#sneaky': false,
    'x.ts#spread': false,
    'x.ts#rename': false,
  });
  // A type argument alone names no table: `typed` deletes something it was handed.
  expect(Object.fromEntries(deletes)).toEqual({ 'x.ts#drop': false });
});

test('a hook named only in a comment or a string does not count; a real call does', () => {
  const text = [
    'export const sneaky = mutation({',
    '  handler: async (ctx, { id }) => {',
    '    // await syncBodyTasks(ctx, id);',
    "    const note = 'leaveBodyTasks(ctx, id)';",
    '    await ctx.db.patch(id, { reviewSettled: [] });',
    '  },',
    '});',
    'export const honest = mutation({',
    '  handler: async (ctx, { id }) => {',
    "    await ctx.db.patch(id, { reviewReason: 'name-conflict' });",
    '    await syncBodyTasks(ctx, id);',
    '  },',
    '});',
  ].join('\n');
  const writes = new Map<string, boolean>();
  scanText('x.ts', text, writes, new Map());
  expect(Object.fromEntries(writes)).toEqual({ 'x.ts#sneaky': false, 'x.ts#honest': true });
});

test('the lint sees a duplicate flag written without the hook, and a clean birth as no flag (B01-7b)', () => {
  const text = [
    'export const flagged = mutation({',
    '  handler: async (ctx, { id, other }) => {',
    "    await ctx.db.patch(id, { dedupStatus: 'near_certain', duplicateCandidateIds: [other] });",
    '  },',
    '});',
    'export const partners = mutation({',
    '  handler: async (ctx, { id }) => {',
    '    await ctx.db.patch(id, { duplicateOf: [] });',
    '    await syncBodyTasks(ctx, id);',
    '  },',
    '});',
    'export const born = mutation({',
    '  handler: async (ctx) => {',
    "    await ctx.db.insert('waterBodies', { name: 'Mud Pond', dedupStatus: 'clean' });",
    '  },',
    '});',
    'export const bornFlagged = mutation({',
    '  handler: async (ctx, { other }) => {',
    "    await ctx.db.insert('waterBodies', { name: 'Mud Pond', duplicateCandidateIds: [other] });",
    '  },',
    '});',
  ].join('\n');
  const writes = new Map<string, boolean>();
  scanText('x.ts', text, writes, new Map());
  expect(Object.fromEntries(writes)).toEqual({
    'x.ts#flagged': false,
    'x.ts#partners': true,
    'x.ts#bornFlagged': false,
  });
});

// ── A bay's re-fit (B01-7c, GR18, D324) ─────────────────────────────────────────────────────────────

/**
 * **Every write of a bay's re-fit question calls the bay's sync.** A re-fit task is read from its bay's
 * `mouthReview`, `mouthStale` and `refitSettled`, and from its side row (`subAreaRefits`); its one
 * writer is `syncSubAreaTask`, never the lake's sync (GR18). So:
 *
 * - every `insert(…)`, `patch(…)` or `replace(…)` whose text names one of the three fields sits in a
 *   function of {@link REFIT_WRITERS}, and that function calls `syncSubAreaTask(`;
 * - every function that writes the side row — names `'subAreaRefits'` and inserts, patches, replaces
 *   or deletes — is one of {@link REFIT_ROW_HELPERS}, and every call of a helper sits in a function
 *   that calls `syncSubAreaTask(`.
 *
 * What it can't see: a bay patched through a variable built elsewhere (the unmerge's field-by-field
 * restore, `unmerge.ts`' `fieldsBack`, which syncs a bay asking nothing again and leaves the rest to its
 * last page's re-cell — `corpusRefits.test.ts` proves the round trip).
 */
const REFIT_WRITERS: Record<string, string> = {
  'subAreas.ts#noteRederivation':
    'a moved shore’s review or stale note, written; the settle lifted',
  'subAreas.ts#rederiveSubArea': 'a mouth save clears the question; the settle goes with it',
  'subAreas.ts#putBackBayReview': 'an undo puts a question back (a redraw’s, a settle’s)',
  'subAreas.ts#answerBayRefit': '*Keep as drawn* stamps the settle (GR21)',
};
/** The side row's writers: each called only from a function that syncs the bay. */
const REFIT_ROW_HELPERS: Record<string, string> = {
  'subAreas.ts#writeRefitRow': 'the newest review’s row, replaced (GR20)',
  'subAreas.ts#markRefitRowSettled': 'the row answered, or asking again (an undo)',
  'subAreas.ts#putBackRefitRow':
    'the row a merge replaced, back with its bay (the unmerge’s `fieldsBack`: it syncs a bay asking nothing, its last page’s re-cell the rest)',
};
const REFIT_FIELD = /\b(mouthReview|mouthStale|refitSettled)\b/;
const REFIT_TABLE = /'subAreaRefits'/;
const REFIT_TABLE_WRITE = /\.(insert|patch|replace|delete)\(/;
const REFIT_SYNC = /\bsyncSubAreaTask\(/;

/** The re-fit writers found in one file: each field writer, side-row writer and helper call site. */
function scanRefitText(
  where: string,
  raw: string,
  fieldWriters: Map<string, boolean>,
  rowWriters: Set<string>,
  helperCalls: Map<string, boolean>,
): void {
  const text = blanked(raw, false);
  const bare = blanked(raw, true);
  const fns = functionsOf(text);
  const syncs = (fn: Fn | undefined) =>
    fn ? REFIT_SYNC.test(bare.slice(fn.start, fn.end)) : false;
  for (const m of text.matchAll(/\b(insert|patch|replace)\(/g)) {
    if (!REFIT_FIELD.test(callAt(text, m.index))) continue;
    const fn = enclosing(fns, m.index);
    const key = `${where}#${fn?.name ?? '?'}`;
    fieldWriters.set(key, (fieldWriters.get(key) ?? true) && syncs(fn));
  }
  for (const fn of fns) {
    const body = text.slice(fn.start, fn.end);
    if (REFIT_TABLE.test(body) && REFIT_TABLE_WRITE.test(body))
      rowWriters.add(`${where}#${fn.name}`);
  }
  // Every file's calls, not only the helper's own: the unmerge calls `putBackRefitRow` from its own.
  for (const helper of Object.keys(REFIT_ROW_HELPERS)) {
    const [file, name] = helper.split('#') as [string, string];
    for (const m of bare.matchAll(new RegExp(`\\b${name}\\(`, 'g'))) {
      const fn = enclosing(fns, m.index);
      if (fn === undefined || (fn.name === name && where === file)) continue;
      const key = `${where}#${fn.name}`;
      helperCalls.set(key, (helperCalls.get(key) ?? true) && syncs(fn));
    }
  }
}

test('every write of a bay’s re-fit question calls the bay’s sync, and the writers are the inventory (B01-7c)', () => {
  const fieldWriters = new Map<string, boolean>();
  const rowWriters = new Set<string>();
  const helperCalls = new Map<string, boolean>();
  for (const p of sources(CONVEX)) {
    const where = relative(CONVEX, p);
    if (where === 'lib/corpusTasks.ts') continue; // the writer itself
    scanRefitText(where, readFileSync(p, 'utf8'), fieldWriters, rowWriters, helperCalls);
  }
  expect([...fieldWriters.keys()].sort()).toEqual(Object.keys(REFIT_WRITERS).sort());
  expect([...fieldWriters.entries()].filter(([, calls]) => !calls).map(([k]) => k)).toEqual([]);
  expect([...rowWriters].sort()).toEqual(Object.keys(REFIT_ROW_HELPERS).sort());
  expect(helperCalls.size).toBeGreaterThan(0);
  expect(helperCalls.get('unmerge.ts#fieldsBack')).toBe(true);
  expect([...helperCalls.entries()].filter(([, calls]) => !calls).map(([k]) => k)).toEqual([]);
});

test('the re-fit lint sees a review written without the sync, a side row written outside its helpers, and a helper called unsynced', () => {
  const text = [
    'export async function sneaky(ctx, id) {',
    "  await ctx.db.patch(id, { mouthReview: { outcome: 'kept', note: '' } });",
    '}',
    'export async function honest(ctx, id) {',
    '  await ctx.db.patch(id, { mouthStale: undefined });',
    '  await syncSubAreaTask(ctx, id);',
    '}',
    'export async function rowWriter(ctx, row) {',
    "  await ctx.db.insert('subAreaRefits', row);",
    '}',
    'export async function writeRefitRow(ctx, row) {',
    "  await ctx.db.insert('subAreaRefits', row);",
    '}',
    'export async function caller(ctx, id) {',
    '  await writeRefitRow(ctx, {});',
    '}',
  ].join('\n');
  const fieldWriters = new Map<string, boolean>();
  const rowWriters = new Set<string>();
  const helperCalls = new Map<string, boolean>();
  scanRefitText('subAreas.ts', text, fieldWriters, rowWriters, helperCalls);
  expect(Object.fromEntries(fieldWriters)).toEqual({
    'subAreas.ts#sneaky': false,
    'subAreas.ts#honest': true,
  });
  expect([...rowWriters].sort()).toEqual(['subAreas.ts#rowWriter', 'subAreas.ts#writeRefitRow']);
  expect(Object.fromEntries(helperCalls)).toEqual({ 'subAreas.ts#caller': false });
  // A helper called from another file is held to the same rule.
  const elsewhere = new Map<string, boolean>();
  scanRefitText(
    'unmerge.ts',
    ['async function back(ctx, id) {', '  await putBackRefitRow(ctx, id, null);', '}'].join('\n'),
    new Map(),
    new Set(),
    elsewhere,
  );
  expect(Object.fromEntries(elsewhere)).toEqual({ 'unmerge.ts#back': false });
});

// ── Place names' one writer (B01-7c, GR26) ─────────────────────────────────────────────────────────────

/**
 * **Every write of a place name's status goes through `writePlaceName`** (`lib/placeNameRows.ts`), the
 * one path that moves `open:placeNames` and keeps `searchText`. Held by literal, as above: an
 * `insert('corpusPlaceNames'`, a `replace(` in a function that names the table, or a `patch(` naming
 * `status`, `name` or `aliases` in a function that names the table (by literal or type argument) —
 * and a row deleted outright (`.delete(` or a sweep's `.drain('corpusPlaceNames'`) in a function that
 * doesn't move the count with it (`deletePlaceName`, `placeNameLeaving`) — each anywhere but the
 * writer itself is a bypass, unless named below with why. **What it can't see:** a patch whose
 * fields arrive through a variable in a function that never names the table; the property test
 * (`placeNamesLane.test.ts`) and the repair's recount are the net for those.
 */
const PLACE_NAME_WRITER = 'lib/placeNameRows.ts';
/** Writes of a place name that move no count and no spelling, or are named here with why. */
const PLACE_NAME_NOT_STATUS: Record<string, string> = {};

/** A delete is the writer's when its function moves the count with it. */
const PLACE_DELETE_HOOK = /\b(deletePlaceName|placeNameLeaving)\(/;

const PLACE_TABLE = /'corpusPlaceNames'/;
const PLACE_FIELD = /\b(status|name|aliases)\s*:/;

/** Each `file#function` writing a place name around the writer. */
function placeNameBypasses(where: string, raw: string): string[] {
  if (where === PLACE_NAME_WRITER) return [];
  const text = blanked(raw, false);
  const fns = functionsOf(text);
  const found = new Set<string>();
  for (const m of text.matchAll(/\b(insert|patch|replace)\(|\.delete\(|\.drain\(/g)) {
    const fn = enclosing(fns, m.index);
    if (fn === undefined) continue;
    const body = text.slice(fn.start, fn.end);
    if (!PLACE_TABLE.test(body)) continue;
    const call = callAt(text, m.index);
    const bypass =
      m[1] === 'insert'
        ? /^insert\(\s*'corpusPlaceNames'/.test(call)
        : m[1] === 'patch'
          ? PLACE_FIELD.test(call) && /corpusPlaceNames/.test(body)
          : m[1] === 'replace'
            ? true
            : m[0] === '.drain('
              ? /^\.drain\(\s*'corpusPlaceNames'/.test(call) && !PLACE_DELETE_HOOK.test(body)
              : /\.query\('corpusPlaceNames'\)/.test(body) && !PLACE_DELETE_HOOK.test(body);
    if (bypass) found.add(`${where}#${fn.name}`);
  }
  return [...found];
}

test('every write of a place name’s status goes through writePlaceName (B01-7c, GR26)', () => {
  const found: string[] = [];
  for (const p of sources(CONVEX)) {
    found.push(...placeNameBypasses(relative(CONVEX, p), readFileSync(p, 'utf8')));
  }
  expect(found.sort()).toEqual(Object.keys(PLACE_NAME_NOT_STATUS).sort());
  // The writer is the one that inserts, and every lane verb calls it.
  const writer = readFileSync(join(CONVEX, PLACE_NAME_WRITER), 'utf8');
  expect(writer).toContain("ctx.db.insert('corpusPlaceNames'");
  expect(writer).toContain('moveCounts(');
  const verbs = readFileSync(join(CONVEX, 'corpusPlaceNames.ts'), 'utf8');
  for (const fn of [
    'importBatch',
    'setPlaceNameLakeImpl',
    'dismissPlaceNameImpl',
    'reopenPlaceNameImpl',
    'setPlaceNameSpellingsImpl',
    'fileAsSpelling',
  ]) {
    const at = functionsOf(blanked(verbs, false)).find((f) => f.name === fn);
    expect(at, fn).toBeDefined();
    expect(verbs.slice(at?.start, at?.end), fn).toContain('writePlaceName(');
  }
  const landmarks = readFileSync(join(CONVEX, 'lib/landmarkRows.ts'), 'utf8');
  const place = functionsOf(blanked(landmarks, false)).find((f) => f.name === 'placeCorpusName');
  expect(landmarks.slice(place?.start, place?.end)).toContain('writePlaceName(');
});

test('the place-name lint sees an insert, a status patch and a delete around the writer', () => {
  const text = [
    'export const sneaky = mutation({',
    "  handler: async (ctx, { id }: { id: Id<'corpusPlaceNames'> }) => {",
    "    await ctx.db.patch(id, { status: 'dismissed' });",
    '  },',
    '});',
    'export const born = mutation({',
    '  handler: async (ctx) => {',
    "    await ctx.db.insert('corpusPlaceNames', { name: 'x', status: 'open' });",
    '  },',
    '});',
    'export const moved = mutation({',
    "  handler: async (ctx, { id }: { id: Id<'corpusPlaceNames'> }) => {",
    '    await ctx.db.patch(id, { waterBodyId: undefined });',
    '  },',
    '});',
    'export const gone = mutation({',
    '  handler: async (ctx) => {',
    "    const row = await ctx.db.query('corpusPlaceNames').first();",
    '    if (row) await ctx.db.delete(row._id);',
    '  },',
    '});',
  ].join('\n');
  expect(placeNameBypasses('x.ts', text).sort()).toEqual(['x.ts#born', 'x.ts#gone', 'x.ts#sneaky']);
  expect(placeNameBypasses(PLACE_NAME_WRITER, text)).toEqual([]);
});

// ── The Pre-Season Pass (B01-7d, GR35, GR36) ──────────────────────────────────────────────────────────

/**
 * **Every write of a pass task's subject calls the pass's sync** (GR36): a pattern's `suppressedAt` or
 * `promotedToFeatureId`, a pin's `promotedToFeatureId` (one regex: both tables name them so), and a
 * pattern row deleted (a `db.delete(` in a function naming `'hazardRecurrence'`) — each enclosing
 * function calls an entry of `lib/corpusPass.ts`. Moderation's paths that move a pin (hide, withdraw,
 * merge) write none of these fields, so this lint doesn't hold them: each calls the sync itself, and
 * the drift repair's pass lap catches an open task any path missed (its walk never revisits a decided
 * one). **What it can't see:** a write whose fields arrive through a variable built elsewhere.
 */
const PASS_SUBJECT_WRITERS: Record<string, string> = {
  'recurrence.ts#suppressImpl': 'a pattern suppressed: its task decided with the row',
  'recurrence.ts#unsuppressImpl': 'a suppression lifted: its task open again, the pass with it',
  'recurrence.ts#promoteFromRecurrenceImpl':
    'a pattern promoted: its task decided with the row; its pins’ in its members’ job (GR37)',
  'recurrence.ts#recomputeBody': 'a pattern a recompute dropped: its task leaves gone',
  'bodyFeatures.ts#promoteHazardImpl': 'a pin promoted: its task decided with the row',
  'bodyFeatures.ts#demoteImpl':
    'a feature demoted: its pattern and the pin it came from back; its members in its job (S9’s)',
  'bodyFeatures.ts#reactivateImpl':
    'a feature put back: its pattern and pin decided again with the row; its members in its job (GR46)',
  // B01-7d: a feature's member pins linked or cleared in steps after its decision, each changed pin's
  // task synced with the decision's row (the decisions' member loops ran past a second).
  'featureMembers.ts#linkMembersPage':
    'a page of a feature’s members linked or cleared: each changed pin’s task synced with the row',
};

/**
 * Writers the pass's sync is owed by another builder (B01-7d), each named with whose — the list only
 * shrinks: once the call lands, the inventory test fails until its line here goes.
 */
const PASS_SYNC_OWED: Record<string, string> = {};

/** The lakes' moves a body merge and its unmerge make: each re-syncs its lakes' pass tasks. */
const PASS_LAKE_MOVERS: readonly string[] = [
  'waterBodies.ts#mergeBodyInto',
  'unmerge.ts#recomputeDerived',
];

/**
 * The functions that write while naming the `corpusPasses` table, by `file#function`. A writer that
 * patches a row by its id (`lib/corpusTaskKinds/pass.ts`' `movePassCounts`, `corpusPasses.ts`'
 * `rollover`) names no table and is not seen here: those are the pass's own two modules.
 */
const PASS_ROW_WRITERS: Record<string, string> = {
  'corpusPasses.ts#beginPass': 'the season’s pass inserted, computing (GR33)',
  'corpusPasses.ts#endPriorPasses': 'an unfinished pass ended when the next opens (D328)',
  'corpusPasses.ts#openPass': 'the opening’s page: its tally and place, the flip to open or done',
};

const PASS_ENTRY = /\b(syncPassTask|syncPassTasks|syncPassTaskRow|schedulePassResync)\(/;
const PASS_FIELD = /\b(suppressedAt|promotedToFeatureId)\b/;
const PATTERN_TABLE = /(?<!(?:Doc|Id|TableNames)<)'hazardRecurrence'/;
const PASS_TABLE = /(?<!(?:Doc|Id|TableNames)<)'corpusPasses'/;
const ANY_WRITE = /\b(insert|patch|replace|delete)\(/;

/** Each `file#function` writing a pass task's subject, and whether it calls the pass's sync. */
function passScanText(where: string, raw: string, out: Map<string, boolean>): void {
  const text = blanked(raw, false);
  const bare = blanked(raw, true);
  const fns = functionsOf(text);
  const calls = (fn: Fn | undefined) =>
    fn ? PASS_ENTRY.test(bare.slice(fn.start, fn.end)) : false;
  for (const m of text.matchAll(/\b(insert|patch|replace)\(/g)) {
    if (!PASS_FIELD.test(callAt(text, m.index))) continue;
    const fn = enclosing(fns, m.index);
    const key = `${where}#${fn?.name ?? '?'}`;
    out.set(key, (out.get(key) ?? true) && calls(fn));
  }
  for (const fn of fns) {
    const body = text.slice(fn.start, fn.end);
    if (PATTERN_TABLE.test(body) && /\bdb\.delete\(/.test(body)) {
      const key = `${where}#${fn.name}`;
      out.set(key, (out.get(key) ?? true) && calls(fn));
    }
  }
}

/** Each `file#function` naming `'corpusPasses'` that writes. */
function passRowWritersOf(where: string, raw: string): string[] {
  const text = blanked(raw, false);
  return functionsOf(text)
    .filter((fn) => {
      const body = text.slice(fn.start, fn.end);
      return PASS_TABLE.test(body) && ANY_WRITE.test(body);
    })
    .map((fn) => `${where}#${fn.name}`);
}

function passScan(root: string) {
  const subjects = new Map<string, boolean>();
  const rows: string[] = [];
  const movers = new Map<string, boolean>();
  for (const p of sources(root)) {
    const where = relative(root, p);
    const raw = readFileSync(p, 'utf8');
    passScanText(where, raw, subjects);
    rows.push(...passRowWritersOf(where, raw));
    const bare = blanked(raw, true);
    for (const fn of functionsOf(blanked(raw, false))) {
      const key = `${where}#${fn.name}`;
      if (PASS_LAKE_MOVERS.includes(key)) {
        movers.set(key, /\bschedulePassResync\(/.test(bare.slice(fn.start, fn.end)));
      }
    }
  }
  return { subjects, rows, movers };
}

test('every write of a pass task’s subject calls the pass’s sync, and the writers are the inventory (B01-7d)', () => {
  const { subjects, rows, movers } = passScan(CONVEX);
  expect([...subjects.keys()].sort()).toEqual(Object.keys(PASS_SUBJECT_WRITERS).sort());
  const skipping = [...subjects.entries()].filter(([, calls]) => !calls).map(([k]) => k);
  expect(skipping.sort()).toEqual(Object.keys(PASS_SYNC_OWED).sort());
  expect(rows.sort()).toEqual(Object.keys(PASS_ROW_WRITERS).sort());
  expect(Object.fromEntries(movers)).toEqual(
    Object.fromEntries(PASS_LAKE_MOVERS.map((k) => [k, true])),
  );
});

test('the pass lint sees a suppression, a promotion and a pattern deleted that skip the sync', () => {
  const text = [
    'export async function sneaky(ctx, id) {',
    '  await ctx.db.patch(id, { suppressedAt: Date.now() });',
    '}',
    'export async function honest(ctx, id) {',
    '  await ctx.db.patch(id, { promotedToFeatureId: undefined });',
    "  await syncPassTask(ctx, 'pattern', id);",
    '}',
    'export async function dropped(ctx, body) {',
    "  const rows = await ctx.db.query('hazardRecurrence').collect();",
    '  for (const row of rows) await ctx.db.delete(row._id);',
    '}',
    'export async function mentioned(ctx, id) {',
    '  // await syncPassTask(ctx, id);',
    "  await ctx.db.patch(id, { promotedToFeatureId: 'f' });",
    '}',
  ].join('\n');
  const out = new Map<string, boolean>();
  passScanText('x.ts', text, out);
  expect(Object.fromEntries(out)).toEqual({
    'x.ts#sneaky': false,
    'x.ts#honest': true,
    'x.ts#dropped': false,
    'x.ts#mentioned': false,
  });
  expect(
    passRowWritersOf('x.ts', "async function f(ctx) { await ctx.db.insert('corpusPasses', {}); }"),
  ).toEqual(['x.ts#f']);
});
