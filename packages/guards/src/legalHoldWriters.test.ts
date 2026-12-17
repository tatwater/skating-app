/**
 * **A legal hold on a support conversation is honored at every door, and written only where listed**
 * (B06, D458).
 *
 * - **The erase doors read only tickets with no hold.** The shared erase deletes as it reads, with no
 *   cursor, so a held ticket it read and skipped would stop it there for good: each door reads at the
 *   index instead (`lib/supportLookups.erasableFromEmail`, `erasableOfClerkUser`). So no function that
 *   builds or runs an erase (one that calls `erasePass(` or `eraseTicket(`, or is listed in
 *   `DOOR_HELPERS`) may read `by_clerk_user_created` or `by_from_email_created`, or call
 *   `ticketsFromEmail(`. The two that read another index — the July clear's resolved range and the
 *   stray finish's marked range — are listed with why a held ticket can't stop them.
 * - **The backstop.** `eraseTicket` itself refuses a held ticket (`isLegallyHeld(`), so a door that
 *   ever reached one fails loudly rather than erasing it.
 * - **Who writes a hold.** Every function that writes the ticket's `legalHold` or a hold's record
 *   (`supportLegalHolds`: an insert, a delete, or a patch of its lift or account fields) is in
 *   `WRITERS`, with what it writes. A new one is a decision, made here where it is read.
 *
 * Comments are blanked by `sourceScan.ts`, so a mention in prose never counts.
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, DECLARATION, sources, uncommented } from './sourceScan';

/** Functions that read an erase's tickets without calling the erase themselves. */
const DOOR_HELPERS = [
  'lib/supportThread.ts:eraseTicketsOf',
  'lib/supportThread.ts:stampHeld',
  'lib/supportErase.ts:aheadOf',
  'lib/supportErase.ts:eraseScopeOf',
  'lib/supportErase.ts:keptOf',
];

/**
 * Erase runners that read their tickets through another index, each with why a held ticket can't
 * stop it: each must also ask `isLegallyHeld(` or be one whose range no held ticket is in.
 */
const OTHER_RANGES: Record<string, string> = {
  'supportClear.ts:clearPass':
    'the resolved range, paged with a cursor: a held ticket is passed by (`isLegallyHeld`) and the ' +
    'cursor moves past it',
  'supportClear.ts:strayPass':
    'tickets marked as being erased: a held ticket is never marked (a hold refuses one being ' +
    'erased, and every press and pass marks only tickets its hold-aware door read)',
};

/** Every writer of a ticket's `legalHold` or of a hold's record, with what it writes. */
const WRITERS: Record<string, string> = {
  'lib/supportHold.ts:stampAccountGone':
    'the account erase: a `held` ticket stamped `accountGone`, its record given `accountGoneAt`',
  'lib/supportHold.ts:purgeLiftedHolds':
    'the daily clear: a lifted record deleted six years after its lift',
  'supportHold.ts:place': 'an admin keeps a conversation: its record inserted, the ticket `held`',
  'supportHold.ts:lift':
    'an admin lifts the hold: the record stamped lifted (and `erasedOnLift` past its account), the ' +
    'ticket’s hold cleared',
};

const FORBIDDEN: [string, RegExp][] = [
  ['by_clerk_user_created', /(['"`])by_clerk_user_created\1/],
  ['by_from_email_created', /(['"`])by_from_email_created\1/],
  ['ticketsFromEmail(', /\bticketsFromEmail\(/],
];

const RUNS_ERASE = /\b(?:erasePass|eraseTicket)\(/;
const WRITES_TICKET_HOLD = /\blegalHold\s*:/;
const WRITES_RECORD =
  /(['"`])supportLegalHolds\1[\s\S]*\.(?:insert|delete)\(|\.(?:insert|delete)\([\s\S]*(['"`])supportLegalHolds\2|\b(?:accountGoneAt|liftedAt|liftedBy|erasedOnLift)\s*:/;
const WRITES = /\.(?:patch|insert|replace|delete)\(/;

/** Each top-level function's code, by name. */
function functionsOf(source: string): { name: string; body: string }[] {
  const text = uncommented(source);
  const starts = [...text.matchAll(DECLARATION)];
  return starts.map((m, i) => ({
    name: m[1] ?? '',
    body: text.slice(m.index ?? 0, starts[i + 1]?.index ?? text.length),
  }));
}

/** Every top-level function in the convex sources, by `file:function` (the schema left out). */
function repoFunctions(): Map<string, string> {
  const found = new Map<string, string>();
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    if (file === 'schema.ts') continue;
    for (const f of functionsOf(readFileSync(path, 'utf8'))) found.set(`${file}:${f.name}`, f.body);
  }
  return found;
}

/** Whether a function's code writes a hold: the ticket's field, or a record. */
function writesHold(body: string): boolean {
  return WRITES.test(body) && (WRITES_TICKET_HOLD.test(body) || WRITES_RECORD.test(body));
}

test('the scan sees a door on a non-hold-aware index, and a hold writer, and not in prose', () => {
  const door = [
    'export async function erasesAll(ctx, erase) {',
    "  const t = await ctx.db.query('supportTickets').withIndex('by_clerk_user_created').take(1);",
    '  await eraseTicket(ctx, t[0], erase);',
    '}',
    'function prose(ctx) {',
    "  // ticketsFromEmail( and 'by_from_email_created' in a comment, then an erase:",
    '  return erasePass(ctx);',
    '}',
  ].join('\n');
  const [erases, quiet] = functionsOf(door);
  expect(FORBIDDEN.filter(([, re]) => re.test(erases?.body ?? '')).map(([n]) => n)).toEqual([
    'by_clerk_user_created',
  ]);
  expect(FORBIDDEN.filter(([, re]) => re.test(quiet?.body ?? ''))).toEqual([]);
  const writer = functionsOf(
    'async function lifts(ctx, r) { await ctx.db.patch(r._id, { liftedAt: 1 }); }\n' +
      "async function places(ctx, id) { await ctx.db.patch(id, { legalHold: 'held' }); }\n" +
      "function reads(ctx) { return ctx.db.query('supportLegalHolds').take(1); }",
  );
  expect(writer.map((f) => writesHold(f.body))).toEqual([true, true, false]);
});

test('no erase door reads a ticket index that holds held tickets, and the backstop stands', () => {
  const all = repoFunctions();
  const runners = [...all].filter(([, body]) => RUNS_ERASE.test(body)).map(([key]) => key);
  // A floor, so the scan can't pass by finding nothing.
  expect(runners).toEqual(expect.arrayContaining(['lib/supportThread.ts:erasePass']));
  const doors = [...new Set([...runners, ...DOOR_HELPERS])];
  const bad: string[] = [];
  for (const key of doors) {
    const body = all.get(key);
    expect(body, `${key} is listed but gone`).toBeDefined();
    for (const [name, re] of FORBIDDEN) if (re.test(body ?? '')) bad.push(`${key}: ${name}`);
  }
  expect(bad, 'read an erase door through `erasableFromEmail` / `erasableOfClerkUser`').toEqual([]);
  for (const key of Object.keys(OTHER_RANGES)) expect(runners).toContain(key);
  expect(all.get('supportClear.ts:clearPass')).toMatch(/\bisLegallyHeld\(/);
  expect(all.get('lib/supportThread.ts:eraseTicket')).toMatch(/\bisLegallyHeld\(/);
});

test('every writer of a legal hold is inventoried', () => {
  const all = repoFunctions();
  const found = [...all].filter(([, body]) => writesHold(body)).map(([key]) => key);
  expect(
    found.sort(),
    'a new writer of a legal hold: list it in WRITERS with what it writes',
  ).toEqual(Object.keys(WRITERS).sort());
});
