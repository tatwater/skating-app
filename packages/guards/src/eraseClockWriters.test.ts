/**
 * **The erasure clock and its held-back row are written together, and only where listed** (Ma284,
 * D463). Machinery › Privacy's *Held back* counts `erasureHolds` rows, one per withdrawn item whose
 * clock a decision or an open flag has stopped. A clock is cleared both when a hold stops it and when
 * an item was never withdrawn, so nothing on the item tells them apart: the row is the only record,
 * and it is right only if every write of the clock moves it in the same transaction.
 *
 * This lint finds, in the convex sources (comments blanked):
 *
 * - every `ctx.db.insert`/`patch`/`replace` whose literal names `eraseAt`, and holds its function to
 *   the inventory below: either it keeps the row itself (`keepHeldRow(`, the writer every clock change
 *   goes through), or it is listed with why the item it writes can have no row — a clock that was
 *   running, or a parked item, has none, and neither does what it leaves;
 * - every write to `erasureHolds` (an insert or a delete, or the table named anywhere else) is in
 *   `lib/eraseClock`, its one writer — `machineryPrivacy.ts` only queries it;
 * - every hard delete of a Report, Post, comment, hazard or access alert, held to the inventory below:
 *   erasure's own deletes (an item erased only once its clock ran, which has no row), or a delete
 *   that drops the item's row with it (`dropHeldRow`, through the Inbox seed's `dropContentSides`).
 *   A delete is seen as `ctx.db.delete(<report|post|comment|hazard|alert>._id)` or a seed drain of a
 *   holdable table by name; one through a generically named id is not, and is caught instead by the
 *   behavior tests' orphan check (`test/heldRows`) wherever a test reaches it.
 *
 * **What it can't see:** a write whose fields arrive through a variable or a spread. The behavior is
 * held too: `convex/erasureOutcome.test.ts` (every path that moves a clock) and the erasure's
 * any-order property (`convex/erasure.test.ts`) check the rows against the clocks after every step
 * (`test/heldRows`), so a writer that skips the row fails there.
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, DECLARATION, enclosing, sources, uncommented } from './sourceScan';

/** Every function that writes an erasable item's `eraseAt`, and how its held-back row stays right. */
const CLOCK_WRITERS: Record<string, { keeps: true } | { noRow: string }> = {
  'lib/eraseClock.ts:refreshClockOf': { keeps: true },
  'lib/eraseClock.ts:recordEraseFailure': {
    noRow:
      'a failed erasure of a due item: its clock was running, so it had no row; it is given a clock ' +
      'again or parked, and neither has one',
  },
  'lib/eraseClock.ts:unparkOnProgress': {
    noRow:
      'a parked item the daily retry erased part-way: parked, it had no row; it goes back on a clock',
  },
  'erasure.ts:eraseComment': {
    noRow:
      'a comment erased to its replies’ shell: `eraseOne` erases only what its second guard ' +
      '(`refreshClockOf`) found unheld, which took any row away in the same transaction',
  },
};

/** Where the one writer keeps the row (each must write `erasureHolds`). */
const ROW_KEEPERS = ['lib/eraseClock.ts:keepHeldRow', 'lib/eraseClock.ts:syncHeldRowOf'];

const CALL = /ctx\.db\.(insert|patch|replace)\(/g;

/** The text of a call from its opening parenthesis to the one that closes it. */
function callSpan(text: string, start: number): string {
  let depth = 0;
  for (let i = text.indexOf('(', start); i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start);
}

/** The body of a named top-level declaration in a convex file, comments blanked. */
function bodyOf(key: string): string {
  const [file, fn] = key.split(':') as [string, string];
  const text = uncommented(readFileSync(`${CONVEX}/${file}`, 'utf8'));
  const starts = [...text.matchAll(DECLARATION)];
  const i = starts.findIndex((m) => m[1] === fn);
  expect(i, `${key} exists`).toBeGreaterThanOrEqual(0);
  return text.slice(starts[i]?.index ?? 0, starts[i + 1]?.index ?? text.length);
}

test('every write of an erasure clock is an inventoried writer that keeps its held-back row', () => {
  const found = new Set<string>();
  const holes: string[] = [];
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    const text = uncommented(readFileSync(path, 'utf8'));
    for (const m of text.matchAll(CALL)) {
      const at = m.index ?? 0;
      if (!/\beraseAt\s*[:,}]/.test(callSpan(text, at))) continue;
      const key = `${file}:${enclosing(text, at)}`;
      found.add(key);
      const entry = CLOCK_WRITERS[key];
      const where = `${file}:${text.slice(0, at).split('\n').length}`;
      if (!entry) holes.push(`${where} writes an erasure clock in an uninventoried function`);
      else if ('keeps' in entry && !/\bkeepHeldRow\(/.test(bodyOf(key))) {
        holes.push(`${where}: ${key} doesn’t keep the held-back row`);
      }
    }
  }
  expect(holes).toEqual([]);
  // The inventory is exact: a new writer is read and listed, a gone one taken off.
  expect([...found].sort()).toEqual(Object.keys(CLOCK_WRITERS).sort());
});

test('`erasureHolds` is written only by `lib/eraseClock`, where the clock is', () => {
  const touching = sources(CONVEX)
    .filter((p) => !p.endsWith('schema.ts'))
    .filter((p) => /['"`]erasureHolds['"`]/.test(uncommented(readFileSync(p, 'utf8'))))
    .map((p) => relative(CONVEX, p))
    .sort();
  expect(touching).toEqual(['lib/eraseClock.ts', 'machineryPrivacy.ts']);
  const reader = uncommented(readFileSync(`${CONVEX}/machineryPrivacy.ts`, 'utf8'));
  for (const m of reader.matchAll(/['"`]erasureHolds['"`]/g)) {
    const before = reader.slice(Math.max(0, (m.index ?? 0) - 20), m.index);
    // A query of the rows, or their type.
    expect(before, 'machineryPrivacy.ts only queries the rows').toMatch(/(?:query\(|Doc<)$/);
  }
  for (const key of ROW_KEEPERS) {
    expect(bodyOf(key), key).toMatch(/insert\('erasureHolds'/);
  }
  // Every write in the writer's file that names the table is one of the keepers'.
  const writer = uncommented(readFileSync(`${CONVEX}/lib/eraseClock.ts`, 'utf8'));
  for (const m of writer.matchAll(/insert\('erasureHolds'/g)) {
    expect(ROW_KEEPERS).toContain(`lib/eraseClock.ts:${enclosing(writer, m.index ?? 0)}`);
  }
  // The clock's one writer keeps the row beside every clock it writes.
  expect(bodyOf('lib/eraseClock.ts:refreshClockOf')).toMatch(/\bkeepHeldRow\(/);
});

/**
 * Every function that hard-deletes a holdable item (a Report, Post, comment, hazard or access alert),
 * and how the item's held-back row goes with it.
 */
const ITEM_DELETERS: Record<string, { drops: true } | { noRow: string }> = {
  ...Object.fromEntries(
    ['eraseComment', 'eraseReport', 'erasePost', 'eraseHazard', 'eraseAlert'].map((fn) => [
      `erasure.ts:${fn}`,
      {
        noRow:
          'erasure, reached only through `eraseOne` for an item its second guard (`refreshClockOf`) ' +
          'found due and unheld, which took any row away in the same transaction (a Post’s members ' +
          'go with an unheld Post, which nothing of theirs holds)',
      },
    ]),
  ),
  'inboxSeed.ts:sweepPeople': { drops: true },
};

/** A delete by the item's own id, named for its kind. */
const ITEM_DELETE =
  /ctx\.db\.delete\(\s*(?:report|post|comment|hazard|alert|accessAlert)\._id\s*\)/g;
/** The Inbox seed's clear: a drain of a holdable table, named. */
const ITEM_DRAIN = /\.drain\(\s*'(?:reports|posts|comments|hazards|accessAlerts)'/g;
/** What drops a seeded item's held-back row: its sides, directly or through a comment's. */
const DROPS_SIDES = /\b(?:dropContentSides|dropComment)\(/;

test('every hard delete of a holdable item is inventoried, and takes its held-back row', () => {
  const found = new Set<string>();
  const holes: string[] = [];
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    const text = uncommented(readFileSync(path, 'utf8'));
    for (const re of [ITEM_DELETE, ITEM_DRAIN]) {
      for (const m of text.matchAll(re)) {
        const at = m.index ?? 0;
        const key = `${file}:${enclosing(text, at)}`;
        found.add(key);
        const entry = ITEM_DELETERS[key];
        const where = `${file}:${text.slice(0, at).split('\n').length}`;
        if (!entry) holes.push(`${where} deletes a holdable item in an uninventoried function`);
        else if ('drops' in entry && re === ITEM_DRAIN && !DROPS_SIDES.test(callSpan(text, at))) {
          holes.push(`${where}: ${key} drains a holdable table without dropping its sides`);
        }
      }
    }
  }
  expect(holes).toEqual([]);
  expect([...found].sort()).toEqual(Object.keys(ITEM_DELETERS).sort());
  // The seed's sides drop the row through the clock's module, and a comment's go through its sides.
  expect(bodyOf('inboxSeed.ts:dropContentSides')).toMatch(/\bdropHeldRow\(/);
  expect(bodyOf('inboxSeed.ts:dropComment')).toMatch(/\bdropContentSides\(/);
  expect(bodyOf('lib/eraseClock.ts:dropHeldRow')).toMatch(/ctx\.db\.delete\(/);
});
