/**
 * **Every insert of a support message is inventoried, and a note or a reply goes through the one
 * writer that asserts its author** (B06). `supportMessages.authorId` became optional when answers
 * emailed in (`kind: 'inbound'`) arrived, since those have no author; a note or a reply written
 * without one would read as "A former staffer" for good. `lib/supportThread.insertStaffMessage`
 * asserts it, by type and at run time — so this lint holds every `insert('supportMessages', …)` in
 * the convex sources to the inventory below, by `file:function`.
 *
 * A new writer of the table — the ingest's inbound message — is added here with what it writes: an
 * inbound-only writer never writes a note or a reply, so it needs no author.
 *
 * **What it can't see:** an insert whose table arrives through a variable, and a `replace` of a
 * message (which names no table); none exists. `convex/supportEmailModel.test.ts` runs every writer
 * of a note or a reply and the assertion itself.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const CONVEX = resolve(__dirname, '../../convex/convex');

/** Every function that inserts a support message, and what it writes. */
const MESSAGE_WRITERS: Record<string, string> = {
  'lib/supportThread.ts:insertStaffMessage':
    'a staffer’s note or reply (`support.addNote`, `support.reply`), its author asserted',
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '_generated' ? [] : sources(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

/** A source with its comments blanked (same length), so a mention in prose never counts. */
const uncommented = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));

const DECLARATION = /^(?:export )?(?:const|async function|function) (\w+)/gm;

function enclosing(text: string, offset: number): string {
  const starts = [...text.matchAll(DECLARATION)].filter((m) => (m.index ?? 0) <= offset);
  return starts.pop()?.[1] ?? '';
}

const INSERT = /\.insert\(\s*['"]supportMessages['"]/g;

test('every insert of a support message is an inventoried writer', () => {
  const found = new Set<string>();
  for (const path of sources(CONVEX)) {
    const text = uncommented(readFileSync(path, 'utf8'));
    for (const m of text.matchAll(INSERT)) {
      found.add(`${relative(CONVEX, path)}:${enclosing(text, m.index ?? 0)}`);
    }
  }
  const unlisted = [...found].filter((key) => !(key in MESSAGE_WRITERS));
  expect(
    unlisted,
    'a new writer of supportMessages: list it, and say whether it writes a note or a reply',
  ).toEqual([]);
  // And none listed is stale.
  expect([...found].sort()).toEqual(Object.keys(MESSAGE_WRITERS).sort());
});

test('the staff writers go through the one that asserts the author', () => {
  const support = uncommented(readFileSync(join(CONVEX, 'support.ts'), 'utf8'));
  expect(support.match(/insertStaffMessage\(ctx, \{/g)).toHaveLength(2);
  const thread = readFileSync(join(CONVEX, 'lib/supportThread.ts'), 'utf8');
  expect(thread).toMatch(/throw new Error\(STAFF_MESSAGE_AUTHOR_ERROR\)/);
});
