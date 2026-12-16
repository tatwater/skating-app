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
 * Comments are blanked (`sourceScan.ts`) by a scan that knows strings, template literals and regular expressions, so
 * a `/*` inside a string never hides the code after it; the table name is matched in any quote,
 * `'…'`, `"…"` or `` `…` ``. The scan's own test holds both shapes.
 *
 * **What it can't see:** an insert whose table name is computed (a variable, a concatenation, a
 * template with a `${}` in it); a `replace` of a message (which names no table); and a `patch` that
 * changes a message's `kind` or drops its author. None exists. `convex/supportEmailModel.test.ts`
 * runs every writer of a note or a reply and the assertion itself.
 */

import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, enclosing, sources, uncommented } from './sourceScan';

/** Every function that inserts a support message, and what it writes. */
const MESSAGE_WRITERS: Record<string, string> = {
  'lib/supportThread.ts:insertStaffMessage':
    'a staffer’s note or reply (`support.addNote`, `support.reply`), its author asserted',
  // Email in (B06-2): neither writes a note or a reply. Each writes an `inbound` message, which has
  // no author — the sender's address is on it instead.
  'lib/supportInbound.ts:joinTicket': 'an emailed answer joining its ticket (`inbound`, no author)',
  'lib/supportInbound.ts:openTicket':
    'an emailed ticket’s opening message, its full text (`inbound`, `opening`, no author)',
};

/** An insert into the table, its name in any of the three quotes. */
const INSERT = /\.insert\(\s*(['"`])supportMessages\1/g;

/** The functions in `source` that insert a support message, by name. */
function writersIn(source: string): string[] {
  const text = uncommented(source);
  return [...text.matchAll(INSERT)].map((m) => enclosing(text, m.index ?? 0));
}

test('the scan sees an insert past a comment opener in a string, and in a template literal', () => {
  const source = [
    'export async function behindAString(ctx) {',
    "  const glob = 'src/*'; // a `/*` inside a string opens no comment",
    "  await ctx.db.insert('supportMessages', row);",
    "  const close = '*/';",
    '}',
    'export async function asATemplate(ctx) {',
    '  await ctx.db.insert(`supportMessages`, row);',
    '}',
    'export async function inATemplatesCode(ctx) {',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source text for the scan, not a template
    '  const s = `${`/*`} ${x}`;',
    '  await ctx.db.insert("supportMessages", row);',
    '  /* a real comment: ctx.db.insert("supportMessages", row) */ const r = /[/*]/.test(s);',
    "  await ctx.db.insert('supportMessages', after); // after a regex holding a comment opener",
    '}',
    '// ctx.db.insert("supportMessages", row) in prose never counts',
  ].join('\n');
  expect(writersIn(source)).toEqual([
    'behindAString',
    'asATemplate',
    'inATemplatesCode',
    'inATemplatesCode',
  ]);
  // Blanking keeps every offset and line.
  expect(uncommented(source)).toHaveLength(source.length);
  expect(uncommented(source).split('\n')).toHaveLength(source.split('\n').length);
});

test('every insert of a support message is an inventoried writer', () => {
  const found = new Set<string>();
  for (const path of sources(CONVEX)) {
    for (const fn of writersIn(readFileSync(path, 'utf8'))) {
      found.add(`${relative(CONVEX, path)}:${fn}`);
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
