/**
 * **Every write of a resolved support ticket stamps when, in the same write, with a number** (B06).
 * The July clear (`supportClear`) reads resolved tickets through `by_status_resolved_at` with a lower
 * bound on the optional `resolvedAt` — the index is not sparse, so an unbounded range would read
 * every ticket lacking it — and so a ticket written `status: 'resolved'` with no `resolvedAt` is never
 * cleared. The other table with a `'resolved'` status is `accessAlerts` (core's `accessAlert` decides
 * it, and its write takes the status from that decision): an alert has no `resolvedAt`, and the clear
 * never reads it, so its write is allowed below by name.
 *
 * **What it checks**, over the convex sources with comments blanked (`sourceScan.ts`, so prose never
 * counts):
 *
 * 1. Each object literal that sets `status: 'resolved'` also sets `resolvedAt` from a plain number
 *    expression ({@link NUMBER_EXPRESSION}: a number, `Date.now()`, a name, or a property chain with
 *    no `?.`) — never `undefined`, `null`, a conditional, a `??` or `||` fallback, or a call.
 * 2. Each write's object literal — the fields of a `ctx.db.patch(id, {…})` or `replace(id, {…})`, the
 *    row of an `insert(table, {…})` — that names `resolvedAt` sets it the same way, or sits in
 *    {@link ALLOWED} with its reason (a reopen clears it, with an `'open'` status in that same
 *    literal).
 * 3. Each write's object literal whose `status` is anything but a string literal — a name, a
 *    property, a conditional, a constant — sits in {@link ALLOWED} with its reason, since a status
 *    from a variable could be `'resolved'` and check 1 couldn't see it. A patch doesn't name its table,
 *    so other tables' writers are listed too, each saying which table it writes.
 *
 * **What it still can't see**, which the behavioral test (`convex/support.test.ts`, *every path that
 * ends with a ticket resolved*) backs:
 *
 * - **the value's type**: a name or a property typed `number | undefined` passes checks 1 and 2 (only
 *   a type checker could tell);
 * - **a write whose fields aren't a literal at the call** — `ctx.db.patch(id, fields)` with `fields`
 *   built elsewhere — and fields **spread** into a literal (`{ ...base, status }` is seen only for
 *   what it names itself);
 * - **a write through a helper** that isn't `patch`, `replace` or `insert` on the database, and code
 *   the scan reads wrongly (a brace inside a string can end a literal early).
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, enclosing, sources, uncommented } from './sourceScan';

const SETS_RESOLVED = /\bstatus:\s*(['"`])resolved\1/g;

/**
 * A plain number expression: a number, `Date.now()`, a name, or a property chain with no optional
 * step. Anything that can be `undefined` by its form — `undefined`, `null`, a conditional, a `??` or
 * `||` fallback, an optional chain, any other call — is not one.
 */
const NUMBER_EXPRESSION =
  /^(?:\d[\d_]*(?:\.\d+)?|Date\.now\(\)|(?!(?:undefined|null)$)[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)$/;

/** A string literal, alone or `as const`: the only status a write may set without a reason. */
const STRING_LITERAL = /^(['"`])[^'"`$]*\1(?:\s+as\s+const)?$/;

/**
 * The writes whose `resolvedAt` or `status` the rules can't read from the literal, each with why it is
 * safe. Keyed `file:declaration` (the top-level declaration the write sits in); `what` says which rule.
 */
const ALLOWED: readonly { where: string; what: 'resolvedAt' | 'status'; why: string }[] = [
  {
    where: 'lib/supportWrites.ts:reopenTicketImpl',
    what: 'resolvedAt',
    why: "a ticket's reopen clears the stamp, with `status: 'open'` in the same literal",
  },
  {
    where: 'lib/inboxFlags.ts:reopenFlagStep',
    what: 'resolvedAt',
    why: "writes `contentFlags`: a flag's reopen clears its own stamp, with `status: 'open'` beside it",
  },
  {
    where: 'accessAlerts.ts:recomputeAlert',
    what: 'status',
    why: "writes `accessAlerts`: its `resolved` is an alert's own, which has no `resolvedAt`",
  },
  {
    where: 'lib/reportAccess.ts:followDay',
    what: 'status',
    why: "writes `accessAlerts`: the lifecycle's own answer, and an alert's `resolved` has no `resolvedAt`",
  },
  {
    where: 'authEmails.ts:claim',
    what: 'status',
    why: "writes `authEmails`: `'dropped'` or `'sending'`",
  },
  {
    where: 'authEmails.ts:settle',
    what: 'status',
    why: "writes `authEmails`: `'sent'` or `'failed'`",
  },
  {
    where: 'hazards.ts:insertHazard',
    what: 'status',
    why: 'writes `hazards`: `active` or `archived` (`HAZARD_STATUSES`)',
  },
  {
    where: 'imageryLive.ts:setWindowTo',
    what: 'status',
    why: "writes `imageryGranules` (the granule transitions' `set`, under the declaration before it)",
  },
  {
    where: 'importRuns.ts:finish',
    what: 'status',
    why: 'writes `importRuns`: `IMPORT_RUN_STATUSES`, no `resolved`',
  },
  {
    where: 'lib/flagResolution.ts:closeFlag',
    what: 'status',
    why: 'writes `contentFlags`: `FLAG_STATUSES`, no `resolved`, and stamps its own `resolvedAt` beside it',
  },
  {
    where: 'lib/inboxItems.ts:createItem',
    what: 'status',
    why: 'writes `inboxItems`: `open` or `decided`',
  },
  {
    where: 'lib/requestDecisions.ts:closeRow',
    what: 'status',
    why: 'writes `corpusRequests`: `REQUEST_STATUSES`, no `resolved`',
  },
];

/** Where the literal that `offset` sits in begins and ends: its braces. */
function braces(text: string, offset: number): { start: number; end: number } {
  let depth = 0;
  let start = offset;
  for (; start >= 0; start--) {
    const c = text[start];
    if (c === '}') depth++;
    else if (c === '{') {
      if (depth === 0) break;
      depth--;
    }
  }
  depth = 0;
  let end = offset;
  for (; end < text.length; end++) {
    const c = text[end];
    if (c === '{') depth++;
    else if (c === '}') {
      if (depth === 0) break;
      depth--;
    }
  }
  return { start, end };
}

/**
 * A literal's own entries, from its opening brace to its closing one: `key: value` (value trimmed),
 * a shorthand `key` (its value the key), spreads left out. Split on commas outside any bracket or
 * string, so a nested literal or a call stays inside its entry's value.
 */
function entriesOf(literal: string): { key: string; value: string }[] {
  const inner = literal.slice(1, -1);
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i] as string;
    if (quote !== null) {
      cur += c;
      if (c === '\\') cur += inner[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  return parts.flatMap((raw) => {
    const part = raw.trim();
    if (part === '' || part.startsWith('...')) return [];
    const colon = /^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/.exec(part);
    if (colon) return [{ key: colon[1] as string, value: (colon[2] as string).trim() }];
    return /^[A-Za-z_$][\w$]*$/.test(part) ? [{ key: part, value: part }] : [];
  });
}

/** Each `status: 'resolved'` in `source`, with whether its literal stamps `resolvedAt` with a number. */
function resolvedWritesIn(source: string): { at: number; stamped: boolean }[] {
  const text = uncommented(source);
  return [...text.matchAll(SETS_RESOLVED)].map((m) => {
    const { start, end } = braces(text, m.index ?? 0);
    const stamp = entriesOf(text.slice(start, end + 1)).find((e) => e.key === 'resolvedAt');
    return {
      at: m.index ?? 0,
      stamped: stamp !== undefined && NUMBER_EXPRESSION.test(stamp.value),
    };
  });
}

/** A database write's call, up to its first argument: the fields or row follow the next comma. */
const WRITE_CALL = /\.(?:patch|replace|insert)\(/g;

/** A write that names `resolvedAt` or `status` in its literal: their values, and where it sits. */
interface Write {
  at: number;
  where: string;
  resolvedAt?: string;
  status?: string;
}

/** Each database write in `source` whose object literal names `resolvedAt` or `status`. */
function writesIn(source: string): Write[] {
  const text = uncommented(source);
  return [...text.matchAll(WRITE_CALL)].flatMap((m): Write[] => {
    // Past the first argument (at depth 0) to the second: a literal, or something the scan can't read.
    let depth = 0;
    let i = (m.index ?? 0) + m[0].length;
    for (; i < text.length; i++) {
      const c = text[i] as string;
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) {
        if (depth === 0) return [];
        depth--;
      } else if (c === ',' && depth === 0) break;
    }
    const open = i + 1 + text.slice(i + 1).search(/\S/);
    if (text[open] !== '{') return [];
    const { end } = braces(text, open + 1);
    const entries = entriesOf(text.slice(open, end + 1));
    const resolvedAt = entries.find((e) => e.key === 'resolvedAt')?.value;
    const status = entries.find((e) => e.key === 'status')?.value;
    if (resolvedAt === undefined && status === undefined) return [];
    return [
      {
        at: m.index ?? 0,
        where: enclosing(text, m.index ?? 0),
        ...(resolvedAt !== undefined ? { resolvedAt } : {}),
        ...(status !== undefined ? { status } : {}),
      },
    ];
  });
}

/** What breaks the rules in `source` (at `file`), as `file:declaration what=value`. */
function breaches(file: string, source: string): string[] {
  const allowed = (where: string, what: 'resolvedAt' | 'status') =>
    ALLOWED.some((a) => a.where === `${file}:${where}` && a.what === what);
  const text = uncommented(source);
  const out = resolvedWritesIn(source)
    .filter((w) => !w.stamped)
    .map((w) => `${file}:${enclosing(text, w.at)} status=resolved, no number resolvedAt`);
  for (const w of writesIn(source)) {
    if (
      w.resolvedAt !== undefined &&
      !NUMBER_EXPRESSION.test(w.resolvedAt) &&
      !allowed(w.where, 'resolvedAt')
    ) {
      out.push(`${file}:${w.where} resolvedAt=${w.resolvedAt}`);
    }
    if (w.status !== undefined && !STRING_LITERAL.test(w.status) && !allowed(w.where, 'status')) {
      out.push(`${file}:${w.where} status=${w.status}`);
    }
  }
  return out;
}

test('the scan reads each literal, a nested one apart, and never prose', () => {
  const source = [
    "await ctx.db.patch(id, { status: 'resolved', resolvedByUserId: me, resolvedAt: now });",
    "await ctx.db.patch(id, { status: 'resolved', meta: { resolvedAt: now } });",
    "await ctx.db.insert('supportTickets', { status: `resolved`, resolvedAt });",
    "// status: 'resolved' in prose",
    "if (ticket.status === 'resolved') return;",
  ].join('\n');
  expect(resolvedWritesIn(source).map((w) => w.stamped)).toEqual([true, false, true]);
});

test('a stamp that can be undefined by its form is no stamp', () => {
  const stamped = (value: string) =>
    resolvedWritesIn(`ctx.db.patch(id, { status: 'resolved', resolvedAt: ${value} });`)[0]?.stamped;
  for (const value of ['now', 'args.now', 'Date.now()', '1_700_000_000_000', 'ticket.resolvedAt']) {
    expect(stamped(value), value).toBe(true);
  }
  for (const value of [
    'undefined',
    'null',
    'done ? now : undefined',
    'prev.resolvedAt ?? now',
    'at || now',
    'prev?.resolvedAt',
    'stampOf(ticket)',
  ]) {
    expect(stamped(value), value).toBe(false);
  }
});

test('a write whose status is not a string literal, or that names resolvedAt without a number, is a breach unless allowed', () => {
  const source = [
    'export async function writer(ctx) {',
    '  await ctx.db.patch(id, { status: next });',
    "  await ctx.db.patch(id, { status: done ? 'resolved' : 'open' });",
    '  await ctx.db.patch(id, { status: RESOLVED, resolvedAt: now });',
    "  await ctx.db.patch(id, { status: 'open', resolvedAt: undefined });",
    '  await ctx.db.patch(id, { resolvedAt: prev?.at });',
    '  await ctx.db.replace(id, { ...row, status });',
    "  await ctx.db.insert('supportTickets', { status: 'open' as const, body });",
    "  await ctx.db.patch(id, { status: 'resolved', resolvedAt: now });",
    '  await ctx.db.patch(id, fields);',
    '}',
  ].join('\n');
  expect(breaches('x.ts', source)).toEqual([
    'x.ts:writer status=next',
    "x.ts:writer status=done ? 'resolved' : 'open'",
    'x.ts:writer status=RESOLVED',
    'x.ts:writer resolvedAt=undefined',
    'x.ts:writer resolvedAt=prev?.at',
    'x.ts:writer status=status',
  ]);
  // The reopen's clearing write, allowed by its file and declaration only.
  const reopen = [
    'export async function reopenTicketImpl(ctx) {',
    "  await ctx.db.patch(id, { status: 'open', resolvedByUserId: undefined, resolvedAt: undefined });",
    '}',
  ].join('\n');
  expect(breaches('lib/supportWrites.ts', reopen)).toEqual([]);
  expect(breaches('lib/other.ts', reopen)).toEqual([
    'lib/other.ts:reopenTicketImpl resolvedAt=undefined',
  ]);
});

test('every write of a resolved ticket stamps a number, and every other status or stamp is a literal or allowed', () => {
  const files = sources(CONVEX).map((path) => ({
    file: relative(CONVEX, path),
    source: readFileSync(path, 'utf8'),
  }));
  // Floors, so the scan can't pass by finding nothing.
  expect(files.flatMap((f) => resolvedWritesIn(f.source)).length).toBeGreaterThanOrEqual(1);
  expect(files.flatMap((f) => writesIn(f.source)).length).toBeGreaterThanOrEqual(20);
  expect(
    files.flatMap((f) => breaches(f.file, f.source)),
    'a ticket written resolved with no number `resolvedAt` is never read by the July clear',
  ).toEqual([]);
  // Each allowance still names a write the scan finds: none outlives its writer.
  const found = new Set(
    files.flatMap((f) =>
      writesIn(f.source).flatMap((w) => [
        ...(w.resolvedAt !== undefined ? [`${f.file}:${w.where}:resolvedAt`] : []),
        ...(w.status !== undefined ? [`${f.file}:${w.where}:status`] : []),
      ]),
    ),
  );
  expect(ALLOWED.filter((a) => !found.has(`${a.where}:${a.what}`)).map((a) => a.where)).toEqual([]);
});
