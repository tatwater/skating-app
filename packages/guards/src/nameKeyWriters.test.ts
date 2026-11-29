/**
 * **A body's folded name keys follow every write of its names, through one writer** (B01-7c, D325
 * amended). The Names lane credits a claim's emails to a body only when no other listed body in the
 * state goes by the same key (`bodyNameKeys`, read by `lib/mentionReads.ts`' namesake read). A key
 * row left behind by a rename, an alias, a state or a standing credits — or blocks — the wrong lake.
 *
 * The keys are derived from the library row and written by `syncBodyNameKeys`, which the library
 * row's one writer (`rebuildBodyLibrary`) calls on each of its exits; so the discipline is the
 * library's, held here at three points:
 *
 * - only `lib/bodyNameKeys.ts` inserts a key row, and only the files listed below name the table;
 * - `rebuildBodyLibrary` calls `syncBodyNameKeys(` on both its exits (a body gone or merged, and a
 *   body with rows);
 * - every writer of what a body is found by — the inventory `searchTextWriters.test.ts` holds, read
 *   from it so a new name writer is held here the moment it is listed there — reaches the library's
 *   refresh: an audit row (`writeAudit(`, whose hook refreshes the body), the queue
 *   (`queueLibraryRefresh(`) or a refresh itself; and the standing transitions (`lib/standing.ts`)
 *   refresh it too. A writer listed with a reason below changes no ingredient of the keys.
 *
 * **What it can't see:** a refresh reached through a helper not named here. The library's drift
 * repair re-reads the oldest rows, and the keys with them.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const CONVEX = resolve(__dirname, '../../convex/convex');

/** The only files that name the key table: its schema, its writer, its reader. */
const NAMES_THE_TABLE = new Set(['schema.ts', 'lib/bodyNameKeys.ts', 'lib/mentionReads.ts']);

/** What reaches the library's refresh from a writer. */
const REFRESHES = [
  'writeAudit(',
  'queueLibraryRefresh(',
  'refreshBodyLibrary(',
  'rebuildBodyLibrary(',
];

/** Body name writers that change no ingredient of the keys, and why. */
const NO_KEY_CHANGE: Record<string, string> = {
  'waterBodies.ts:writeSearchTextOne': 'rewrites the search text alone, from names already stored',
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '_generated' ? [] : sources(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

const DECLARATION = /^(?:export )?(?:const|async function|function) (\w+)/gm;

/** A top-level declaration's text, to the next one. */
function declaration(text: string, name: string): string | null {
  const starts = [...text.matchAll(DECLARATION)].map((m) => ({ at: m.index ?? 0, name: m[1] }));
  const i = starts.findIndex((s) => s.name === name);
  if (i < 0) return null;
  return text.slice(starts[i]?.at ?? 0, starts[i + 1]?.at ?? text.length);
}

const read = (file: string) => readFileSync(join(CONVEX, file), 'utf8');

test('only the keys’ writer inserts a key row, and only its schema, writer and reader name the table', () => {
  const holes: string[] = [];
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    const text = readFileSync(path, 'utf8');
    if (text.includes("ctx.db.insert('bodyNameKeys'") && file !== 'lib/bodyNameKeys.ts') {
      holes.push(`${file} inserts a key row outside \`syncBodyNameKeys\``);
    }
    if (/'bodyNameKeys'/.test(text) && !NAMES_THE_TABLE.has(file)) {
      holes.push(`${file} names \`bodyNameKeys\`: write it through \`syncBodyNameKeys\``);
    }
  }
  expect(holes).toEqual([]);
});

test('the library row’s writer keeps the keys on each of its exits', () => {
  const rebuild = declaration(read('lib/bodyLibrary.ts'), 'rebuildBodyLibrary') ?? '';
  expect(rebuild).not.toBe('');
  const gone = rebuild.slice(0, rebuild.indexOf('const shared'));
  expect(gone, 'the exit for a body gone or merged').toContain(
    'syncBodyNameKeys(ctx, waterBodyId, null)',
  );
  expect(rebuild.slice(rebuild.indexOf('const shared')), 'the exit for a body with rows').toContain(
    'syncBodyNameKeys(',
  );
});

test('every writer of what a body is found by reaches the library’s refresh, and so its keys', () => {
  const inventory = read('../../guards/src/searchTextWriters.test.ts');
  const block = inventory.slice(
    inventory.indexOf('const BODY_WRITERS'),
    inventory.indexOf('};', inventory.indexOf('const BODY_WRITERS')),
  );
  const writers = [...block.matchAll(/'([\w/]+\.ts):(\w+)'/g)].map(
    (m) => [m[1] ?? '', m[2] ?? ''] as const,
  );
  expect(writers.length).toBeGreaterThan(5);
  const holes: string[] = [];
  for (const [file, fn] of writers) {
    const key = `${file}:${fn}`;
    if (key in NO_KEY_CHANGE) continue;
    const text = declaration(read(file), fn);
    if (text === null) holes.push(`${key} not found`);
    else if (!REFRESHES.some((r) => text.includes(r))) {
      holes.push(`${key} writes a body’s names without reaching the library’s refresh`);
    }
  }
  const standing = read('lib/standing.ts');
  if (!REFRESHES.some((r) => standing.includes(r))) {
    holes.push('lib/standing.ts moves a standing without reaching the library’s refresh');
  }
  expect(holes).toEqual([]);
});
