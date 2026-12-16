/**
 * **Every write of a resolved support ticket stamps when, in the same write** (B06). The July clear
 * (`supportClear`) reads resolved tickets through `by_status_resolved_at` with a lower bound on the
 * optional `resolvedAt` — the index is not sparse, so an unbounded range would read every ticket
 * lacking it — and so a ticket written `status: 'resolved'` with no `resolvedAt` is never cleared.
 * Only support tickets carry a `'resolved'` status (`lib/enums.SUPPORT_STATUSES`).
 *
 * **What it checks:** each object literal in the convex sources that sets `status: 'resolved'` also
 * sets `resolvedAt`. Comments are blanked (`sourceScan.ts`), so a mention in prose never counts. What
 * it can't see: a status written from a variable, or a literal spread in from elsewhere. None exists:
 * the one writer is `lib/supportWrites.resolveTicketImpl`.
 */

import { readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { expect, test } from 'vitest';
import { CONVEX, sources, uncommented } from './sourceScan';

const SETS_RESOLVED = /\bstatus:\s*(['"`])resolved\1/g;

/** The object literal around `offset`: from its opening brace to the matching close. */
function literalAround(text: string, offset: number): string {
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
  // Its own keys only: what sits in a nested literal is another object's.
  let own = '';
  depth = 0;
  for (const c of text.slice(start, end + 1)) {
    if (c === '{') depth++;
    if (depth <= 1) own += c;
    if (c === '}') depth--;
  }
  return own;
}

/** Each `status: 'resolved'` in `source` with whether its literal stamps `resolvedAt`. */
function resolvedWritesIn(source: string): { at: number; stamped: boolean }[] {
  const text = uncommented(source);
  return [...text.matchAll(SETS_RESOLVED)].map((m) => ({
    at: m.index ?? 0,
    stamped: /\bresolvedAt\s*[:,}]/.test(literalAround(text, m.index ?? 0)),
  }));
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

test('every write of a resolved ticket stamps resolvedAt in the same write', () => {
  const writes = sources(CONVEX).flatMap((path) =>
    resolvedWritesIn(readFileSync(path, 'utf8')).map((w) => ({
      where: `${relative(CONVEX, path)}@${w.at}`,
      stamped: w.stamped,
    })),
  );
  // A floor, so the scan can't pass by finding nothing.
  expect(writes.length).toBeGreaterThanOrEqual(1);
  expect(
    writes.filter((w) => !w.stamped).map((w) => w.where),
    'a ticket written resolved with no `resolvedAt` is never read by the July clear',
  ).toEqual([]);
});
