/**
 * **One module writes the kept images' totals** (B06-6). `emailImageTotals` holds, per lane, the
 * number that lane's ceiling (its binding's `caps.bytesMax`; support's is core's
 * `SUPPORT_IMAGE_BYTES_MAX`) is checked against; it stays exact only
 * if every change to it goes through `lib/emailImageTotals.ts`'s `countKept` and
 * `uncountDeleted`, called in the transaction that stores or deletes a counted file. So no other
 * convex source may name the table, in any quote — not to write it, and not to read it either (the
 * module's `imageTotals` is the read). The schema defines it by an unquoted key.
 *
 * And every function that calls those two writers, or lets a file go through `letFileGo` (the one
 * delete that takes a counted file's bytes off), is inventoried with what it lets go: a new one fails
 * until it is read for its count.
 *
 * Comments are blanked by `sourceScan.ts`, so prose may name it. Tests may (to read what was
 * counted), and `_generated` does.
 *
 * **What it can't see:** a table name that is computed. None exists.
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, enclosing, sources, uncommented } from './sourceScan';

const TABLE = /(['"`])emailImageTotals\1/;
/** The one module that reads and writes it (the schema defines it by an unquoted key). */
const ALLOWED = ['lib/emailImageTotals.ts'];

test('the scan sees the name in any quote, and not in prose', () => {
  expect(TABLE.test(uncommented(`ctx.db.query("emailImageTotals")`))).toBe(true);
  expect(TABLE.test(uncommented('ctx.db.insert(`emailImageTotals`, row)'))).toBe(true);
  expect(TABLE.test(uncommented(`// ctx.db.patch('emailImageTotals')`))).toBe(false);
  expect(TABLE.test(uncommented(`/** the 'emailImageTotals' row */ x()`))).toBe(false);
});

test('no convex source but its own module names the total', () => {
  const naming = sources(CONVEX)
    .filter((path) => TABLE.test(uncommented(readFileSync(path, 'utf8'))))
    .map((path) => relative(CONVEX, path))
    .sort();
  expect(
    naming,
    'change the kept images’ total only through lib/emailImageTotals.ts (countKept, uncountDeleted)',
  ).toEqual([...ALLOWED].sort());
  // A floor: the table this is about exists.
  expect(readFileSync(`${CONVEX}/schema.ts`, 'utf8')).toMatch(
    /^\s+emailImageTotals: defineTable\(/m,
  );
});

test('the module writes it only in its two writers', () => {
  const text = uncommented(readFileSync(`${CONVEX}/lib/emailImageTotals.ts`, 'utf8'));
  const exported = [...text.matchAll(/^export (?:async )?function (\w+)/gm)].map((m) => m[1]);
  expect(exported.sort()).toEqual(['countKept', 'imageTotals', 'uncountDeleted']);
  // Inserts and patches: one of each in each writer.
  expect(text.match(/\.insert\(/g)).toHaveLength(2);
  expect(text.match(/\.patch\(/g)).toHaveLength(2);
  expect(text).not.toMatch(/\.(?:replace|delete)\(/);
});

/** Every function that changes the total, or lets a file go, with what it counts or lets go. */
const COUNTERS: Record<string, string> = {
  'lib/emailImages.ts:letFileGo':
    'the one way a stored file goes: its counted bytes off once it is really deleted, or on a tombstone',
  'lib/emailImages.ts:attachImage':
    'counts the file it attaches; a file it refuses was never counted, and is let go uncounted',
  'lib/emailImages.ts:reconcileDead': 'a dead run’s file, never attached, so never counted',
  'lib/emailImages.ts:sweepImages':
    'a tombstone’s bytes off once its retry deletes the file; a kept image whose message is gone',
  'lib/emailImages.ts:eraseImagesOfMessage':
    'a message’s kept files, each at the bytes it was counted at',
  'lib/emailImages.ts:deleteKeptImage':
    'a kept image a staff member deleted (support’s through `support.deleteImage`), at its counted bytes',
};

const CALL = /\b(countKept|uncountDeleted|letFileGo)\(/g;

/** The functions in `source` that call a writer of the total or `letFileGo`, by name. */
function countersIn(source: string): string[] {
  const text = uncommented(source);
  return [...text.matchAll(CALL)]
    .filter((m) => !/function\s+$/.test(text.slice(Math.max(0, (m.index ?? 0) - 16), m.index)))
    .map((m) => enclosing(text, m.index ?? 0));
}

test('the callers’ scan skips a definition and prose', () => {
  const source = [
    'export async function letFileGo(ctx, id, now, counted) {',
    '  await uncountDeleted(ctx, counted, 1);',
    '}',
    '// letFileGo(ctx, id, now) in prose',
    'async function other(ctx) {',
    '  await letFileGo(ctx, id, now);',
    '}',
  ].join('\n');
  expect(countersIn(source)).toEqual(['letFileGo', 'other']);
});

test('every function that changes the total or lets a file go is inventoried', () => {
  const found = new Set<string>();
  for (const path of sources(CONVEX)) {
    const rel = relative(CONVEX, path);
    if (ALLOWED.includes(rel)) continue;
    for (const fn of countersIn(readFileSync(path, 'utf8'))) found.add(`${rel}:${fn}`);
  }
  expect(
    [...found].filter((f) => !(f in COUNTERS)),
    'a new caller of countKept, uncountDeleted or letFileGo: read it for its count, then list it',
  ).toEqual([]);
  expect(Object.keys(COUNTERS).filter((f) => !found.has(f))).toEqual([]);
});
