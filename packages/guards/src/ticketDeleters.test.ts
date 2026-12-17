/**
 * **Every function that could delete a support ticket is inventoried, and each erases through the
 * one shared erase** (B06). A ticket has rows hanging off it that nothing else cleans up in time: its
 * messages (and their kept images), the ledger's record of each email that opened or joined it
 * (`supportInbound`, its sender's address), and its Inbox item. `lib/supportThread`'s `eraseTicket`
 * takes all but the last, and `leaveErasedTickets` leaves each erased ticket's Inbox item; a
 * deleter that skipped either would leave a stranger's address in the ledger, or a phantom open item
 * counted in the console.
 *
 * **What counts as a deleter:** a function whose code names `supportTickets` (in any quote: a query,
 * a drain, an `Id<…>`, a `Doc<…>`) and deletes something (`.delete(` or a seed sweep's `.drain(`),
 * or one that calls `eraseTicket(`. Each is in exactly one list below, by `file:function`:
 *
 * - **`THE_ERASE`**: the shared erase itself, whose code must take a ticket's messages with their
 *   images (`eraseImagesOf(`) and its ledger rows (`inboundOfTicket(`) before it deletes the ticket,
 *   and refuse a ticket kept for a legal reason (`isLegallyHeld(`, D458) before any of that;
 * - **`ERASES_THROUGH_IT`**: deletes tickets by calling `eraseTicket(`, and must also call
 *   `leaveErasedTickets(` (whose own code must call `leaveMember(`);
 * - **`OWN_WAY`**: deletes tickets another way, each with why that is safe and what it does instead.
 *   It must still leave each ticket's Inbox item (a call of `leaveMember(` or of the seed's `leave(`).
 *
 * Comments are blanked by `sourceScan.ts`, so a mention in prose never counts. What it can't see: a
 * delete of a ticket id that reached a function which never names the table, or a computed table
 * name. None exists.
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, DECLARATION, sources, uncommented } from './sourceScan';

/** The shared erase of one ticket: its messages and their images, its ledger rows, the ticket. */
const THE_ERASE: Record<string, string> = {
  'lib/supportThread.ts:eraseTicket': 'one ticket and everything on it, in passes',
};

/** Every function that deletes tickets through the shared erase, and leaves their Inbox items. */
const ERASES_THROUGH_IT: Record<string, string> = {
  'lib/supportThread.ts:erasePass':
    'one pass over its doors: a departing person’s tickets (`eraseTicketsOf`, by their Clerk ' +
    'subject and each address they are known by), or what one Erase in the console takes ' +
    '(`lib/supportErase`)',
  'supportClear.ts:clearPass':
    'the July clear: resolved tickets before the season’s cutoff, an appeal still standing held, ' +
    'a conversation kept for a legal reason passed by',
};

/** Deleters of tickets that don't use the shared erase, with why that is safe. */
const OWN_WAY: Record<string, string> = {
  'inboxSeed.ts:sweepPeople':
    'the seed’s sweep of a fake person, which drains their tickets through `dropTicket`',
  'inboxSeed.ts:dropTicket':
    'a seeded ticket, under the seed sweep’s own budget: its Inbox item (`leave`), its messages with ' +
    'their images, its audit rows. No ledger row: the seed writes none, and a fake person’s ticket ' +
    'is mailed to no one who could answer it; a row that did reach one would go with the ledger’s ' +
    '30-day purge',
};

const NAMES_TICKETS = /(['"`])supportTickets\1/;
const DELETES = /\.(?:delete|drain)\(/;
const CALLS_ERASE = /\beraseTicket\(/;

/** Each top-level function's code, by name: from its declaration to the next. */
function functionsOf(source: string): { name: string; body: string }[] {
  const text = uncommented(source);
  const starts = [...text.matchAll(DECLARATION)];
  return starts.map((m, i) => ({
    name: m[1] ?? '',
    body: text.slice(m.index ?? 0, starts[i + 1]?.index ?? text.length),
  }));
}

/** The deleters in `source`, each with its code. */
function deletersIn(source: string): { name: string; body: string }[] {
  return functionsOf(source).filter(
    (f) => (NAMES_TICKETS.test(f.body) && DELETES.test(f.body)) || CALLS_ERASE.test(f.body),
  );
}

/** What a deleter's code is missing, by its list. */
function missingOf(list: 'erase' | 'through' | 'own', body: string): string[] {
  const needs: [string, RegExp][] =
    list === 'erase'
      ? [
          ['eraseImagesOf', /\beraseImagesOf\(/],
          ['inboundOfTicket', /\binboundOfTicket\(/],
          ['a delete', /\.delete\(/],
          // The backstop (D458): a ticket kept for a legal reason is refused before anything goes.
          ['the legal-hold backstop', /\bisLegallyHeld\(/],
        ]
      : list === 'through'
        ? [['leaveErasedTickets', /\bleaveErasedTickets\(/]]
        : [['leaveMember or leave', /\b(?:leaveMember|leave)\(/]];
  return needs.filter(([, re]) => !re.test(body)).map(([name]) => name);
}

const repo = () => sources(CONVEX).map((path) => ({ path, text: readFileSync(path, 'utf8') }));

/** Every deleter in the repo, by `file:function`. */
function repoDeleters(): Map<string, string> {
  const found = new Map<string, string>();
  for (const { path, text } of repo()) {
    for (const d of deletersIn(text)) found.set(`${relative(CONVEX, path)}:${d.name}`, d.body);
  }
  return found;
}

test('the scan finds a ticket deleter in any quote, by a call of the erase, and not in prose', () => {
  const source = [
    "export async function dropsOne(ctx, id: Id<'supportTickets'>) {",
    '  await ctx.db.delete(id);',
    '}',
    'async function drainsThem(s) {',
    '  await s.drain(`supportTickets`, () => next());',
    '}',
    'export async function erasesThem(ctx, ticket, erase) {',
    '  await eraseTicket(ctx, ticket, erase);',
    '}',
    'function readsOnly(ctx) {',
    '  return ctx.db.query("supportTickets").take(5);',
    '}',
    '// ctx.db.delete(ticket._id) of a supportTickets row, in prose',
    'function deletesSomethingElse(ctx, id) {',
    "  /* 'supportTickets' */ await ctx.db.delete(id);",
    '}',
  ].join('\n');
  const found = deletersIn(source);
  expect(found.map((d) => d.name)).toEqual(['dropsOne', 'drainsThem', 'erasesThem']);
  // A caller of the erase that never leaves the Inbox is missing it.
  expect(missingOf('through', found[2]?.body ?? '')).toEqual(['leaveErasedTickets']);
  // An erase that skips the ledger is missing it.
  const skipsLedger = [
    'export async function eraseTicket(ctx, ticket, erase) {',
    "  if (isLegallyHeld(ticket)) throw new Error('held');",
    '  for (const m of messages) { await eraseImagesOf(ctx, m); await ctx.db.delete(m._id); }',
    '  await ctx.db.delete(ticket._id);',
    '}',
  ].join('\n');
  expect(missingOf('erase', deletersIn(skipsLedger)[0]?.body ?? '')).toEqual(['inboundOfTicket']);
});

test('every function that could delete a ticket is inventoried', () => {
  const found = repoDeleters();
  const listed = { ...THE_ERASE, ...ERASES_THROUGH_IT, ...OWN_WAY };
  // A floor, so the scan can't pass by finding nothing.
  expect(found.size).toBeGreaterThanOrEqual(Object.keys(THE_ERASE).length + 1);
  const unlisted = [...found.keys()].filter((key) => !(key in listed));
  expect(
    unlisted,
    'a new function that deletes support tickets: erase each through `eraseTicket` and then ' +
      '`leaveErasedTickets`, and list it in ERASES_THROUGH_IT; or say in OWN_WAY why it is safe not to',
  ).toEqual([]);
  // None listed is stale.
  expect([...found.keys()].sort()).toEqual(Object.keys(listed).sort());
});

test('the shared erase takes the ledger rows and images, and each caller leaves the Inbox item', () => {
  const found = repoDeleters();
  const missing: string[] = [];
  const check = (list: Record<string, string>, kind: 'erase' | 'through' | 'own') => {
    for (const key of Object.keys(list)) {
      for (const need of missingOf(kind, found.get(key) ?? '')) missing.push(`${key}: ${need}`);
    }
  };
  check(THE_ERASE, 'erase');
  check(ERASES_THROUGH_IT, 'through');
  check(OWN_WAY, 'own');
  expect(missing).toEqual([]);
  // And leaving an erased ticket's Inbox item is `leaveMember`, each.
  const thread = uncommented(readFileSync(`${CONVEX}/lib/supportThread.ts`, 'utf8'));
  const leave = functionsOf(thread).find((f) => f.name === 'leaveErasedTickets');
  expect(leave?.body).toMatch(/\bleaveMember\(/);
});
