/**
 * **Every function that could delete a message of a lane that keeps emailed images is inventoried,
 * and each that does lets its images go first** (B06-6). A kept image is a file in storage that only
 * its message names; delete the message without the mechanism's `eraseImagesOfMessage` (or the
 * lane's own wrapper of it: support's `eraseImagesOf`) and the file, and the room it takes in its
 * lane's total, are left with nothing pointing at them. (The daily sweep's drift check would find
 * them a day later — this lint is so it never has to.)
 *
 * **Which tables:** every lane's message table, read from the sources — each binding's literal
 * `messageTable: '…'` (support's: `'supportMessages'`, `lib/supportEmailImages`), which must agree
 * with `lib/enums`' `EMAIL_IMAGE_LANE_TABLES` lines (`message: '…'`). A lane added with its binding
 * is guarded from the commit that adds it.
 *
 * **Which erases count:** a call of `eraseImagesOfMessage(`, or of a wrapper — a function whose own
 * code calls it.
 *
 * A function is a candidate when its code names one of those tables (in any quote: a query, a drain,
 * a `v.id(…)`, an `Id<…>`) and deletes something (`.delete(` or a seed sweep's `.drain(`). Each
 * candidate is in exactly one of two lists below, by `file:function`:
 *
 * - **`DELETES_MESSAGES`**: it deletes messages, and its code calls the erase or a wrapper;
 * - **`DELETES_OTHER_ROWS`**: it names a table but what it deletes is something else — each with
 *   what that is.
 *
 * Comments are blanked by `sourceScan.ts`, so a mention in prose never counts.
 *
 * **What it can't see:** a delete of a message id that reached a function which never names the table
 * (an id passed as a bare `string`, or through a generic helper that deletes whatever it is handed),
 * and a table name that is computed. None exists; the drift check is the backstop for both.
 */

import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, DECLARATION, sources, uncommented } from './sourceScan';

/** Every function that deletes a lane's messages: each lets the message's images go first. */
const DELETES_MESSAGES: Record<string, string> = {
  'lib/supportThread.ts:eraseTicket':
    'a ticket’s support messages, every one, before the ticket (the shared erase, `eraseTicket`, ' +
    'a departing person’s through `eraseTicketsOf`)',
  'inboxSeed.ts:dropTicket': 'a seeded ticket’s support messages, when the seed is dropped',
};

/** Functions that name a lane's message table and delete, but never a message — with what they delete. */
// None today: the image erase (`lib/emailImages.eraseImagesOfMessage`) is lane-neutral and never
// names a lane's table; support's own wrapper names its table but deletes nothing.
const DELETES_OTHER_ROWS: Record<string, string> = {};

/** The erase every deleter calls, directly or through a lane's wrapper. */
const ERASE = 'eraseImagesOfMessage';
const DELETES = /\.(?:delete|drain)\(/;
/** A binding's message table, as it names it. */
const BINDING_TABLE = /\bmessageTable:\s*(['"`])(\w+)\1/g;
/** A lane's line in `lib/enums`: its message table. */
const LANE_LINE_TABLE = /\bmessage:\s*(['"`])(\w+)\1/g;

/** Each top-level function's code, by name: from its declaration to the next. */
function functionsOf(source: string): { name: string; body: string }[] {
  const text = uncommented(source);
  const starts = [...text.matchAll(DECLARATION)];
  return starts.map((m, i) => ({
    name: m[1] ?? '',
    body: text.slice(m.index ?? 0, starts[i + 1]?.index ?? text.length),
  }));
}

/** The message tables bindings in `source` name (`messageTable: '…'`). */
function bindingTablesIn(source: string): string[] {
  return [...uncommented(source).matchAll(BINDING_TABLE)].map((m) => m[2] ?? '');
}

/** The message tables of `lib/enums`' lane lines (`EMAIL_IMAGE_LANE_TABLES`). */
function laneLineTablesIn(enums: string): string[] {
  const text = uncommented(enums);
  const at = text.indexOf('EMAIL_IMAGE_LANE_TABLES =');
  const end = text.indexOf('] as const', at);
  if (at < 0 || end < 0) throw new Error('lib/enums: EMAIL_IMAGE_LANE_TABLES not found');
  return [...text.slice(at, end).matchAll(LANE_LINE_TABLE)].map((m) => m[2] ?? '');
}

/** The wrappers of the erase in `source`: functions whose own code calls it. */
function wrappersIn(source: string): string[] {
  const calls = new RegExp(`\\b${ERASE}\\(`);
  return functionsOf(source)
    .filter((f) => f.name !== ERASE && calls.test(f.body))
    .map((f) => f.name);
}

/** The candidates in `source`: functions naming one of `tables` that delete something. */
function candidatesIn(
  source: string,
  tables: readonly string[],
  wrappers: readonly string[],
): { name: string; erases: boolean }[] {
  const names = new RegExp(`(['"\`])(?:${tables.join('|')})\\1`);
  const erases = new RegExp(`\\b(?:${[ERASE, ...wrappers].join('|')})\\(`);
  return functionsOf(source)
    .filter((f) => names.test(f.body) && DELETES.test(f.body))
    .map((f) => ({ name: f.name, erases: erases.test(f.body) }));
}

/** The repo's lanes: their message tables and the erase's wrappers, read from every source. */
function lanesOf(files: readonly { path: string; text: string }[]) {
  const tables = new Set(files.flatMap((f) => bindingTablesIn(f.text)));
  const wrappers = files.flatMap((f) => wrappersIn(f.text));
  return { tables: [...tables].sort(), wrappers };
}

const repo = () => sources(CONVEX).map((path) => ({ path, text: readFileSync(path, 'utf8') }));

test('the scan finds a deleter of any lane’s table by its binding, in any quote, and not in prose', () => {
  // A scratch lane: its binding names its table, and support's wrapper is a wrapper.
  const binding = [
    'export const POSTS_LANE = {',
    "  lane: 'posts',",
    "  messageTable: 'postMessages',",
    '};',
    '// messageTable: "proseOnly"',
    'export function eraseImagesOf(ctx, message, now) {',
    '  return eraseImagesOfMessage(ctx, SUPPORT_IMAGE_LANE, message, now);',
    '}',
  ].join('\n');
  const deleters = [
    'export async function dropsOne(ctx, id: Id<"supportMessages">) {',
    '  await ctx.db.delete(id);',
    '}',
    'async function drainsThem(s) {',
    '  await s.drain(`supportMessages`, () => next(), async (m) => eraseImagesOf(s.ctx, m));',
    '}',
    "export async function dropsAPost(ctx, id: Id<'postMessages'>) {",
    '  await ctx.db.delete(id);',
    '}',
    "export async function erasesAPost(ctx, id: Id<'postMessages'>, post) {",
    '  await eraseImagesOfMessage(ctx, POSTS_LANE, post, 0);',
    '  await ctx.db.delete(id);',
    '}',
    'function readsOnly(ctx) {',
    "  return ctx.db.query('postMessages').take(5);",
    '}',
    '// ctx.db.delete(message._id) of a supportMessages row, in prose',
    'function deletesSomethingElse(ctx, id) {',
    '  /* "postMessages" */ await ctx.db.delete(id);',
    '}',
  ].join('\n');
  const lanes = lanesOf([
    { path: 'a.ts', text: binding },
    { path: 'b.ts', text: "const SUPPORT = { messageTable: 'supportMessages' };" },
  ]);
  expect(lanes).toEqual({
    tables: ['postMessages', 'supportMessages'],
    wrappers: ['eraseImagesOf'],
  });
  expect(candidatesIn(deleters, lanes.tables, lanes.wrappers)).toEqual([
    { name: 'dropsOne', erases: false },
    { name: 'drainsThem', erases: true },
    { name: 'dropsAPost', erases: false },
    { name: 'erasesAPost', erases: true },
  ]);
});

test('every lane’s message table is named by its binding, and only those', () => {
  const files = repo();
  const { tables, wrappers } = lanesOf(files);
  const enums = readFileSync(join(CONVEX, 'lib/enums.ts'), 'utf8');
  expect(tables).toEqual([...new Set(laneLineTablesIn(enums))].sort());
  // Support's today, so the scan can't pass by finding none; and its wrapper.
  expect(tables).toContain('supportMessages');
  expect(wrappers).toContain('eraseImagesOf');
});

test('every function that could delete a lane’s message is inventoried', () => {
  const files = repo();
  const { tables, wrappers } = lanesOf(files);
  const found = new Map<string, boolean>();
  for (const { path, text } of files) {
    for (const c of candidatesIn(text, tables, wrappers)) {
      found.set(`${relative(CONVEX, path)}:${c.name}`, c.erases);
    }
  }
  // A floor, so the scan can't pass by finding nothing.
  expect(found.size).toBeGreaterThanOrEqual(Object.keys(DELETES_MESSAGES).length);
  const listed = { ...DELETES_MESSAGES, ...DELETES_OTHER_ROWS };
  const unlisted = [...found.keys()].filter((key) => !(key in listed));
  expect(
    unlisted,
    `a new function that names a lane's message table (${tables.join(', ')}) and deletes: if it ` +
      `deletes messages, call ${ERASE} (or its lane's wrapper) first and list it in ` +
      'DELETES_MESSAGES; if not, say what it deletes',
  ).toEqual([]);
  // None listed is stale, and no key is in both lists.
  expect([...found.keys()].sort()).toEqual(Object.keys(listed).sort());
  expect(Object.keys(DELETES_MESSAGES).filter((k) => k in DELETES_OTHER_ROWS)).toEqual([]);
});

test('each that deletes messages lets their images go', () => {
  const files = repo();
  const { tables, wrappers } = lanesOf(files);
  const missing: string[] = [];
  for (const { path, text } of files) {
    for (const c of candidatesIn(text, tables, wrappers)) {
      const key = `${relative(CONVEX, path)}:${c.name}`;
      if (key in DELETES_MESSAGES && !c.erases) missing.push(key);
    }
  }
  expect(missing, `delete a message only after ${ERASE} has let its images go`).toEqual([]);
});
