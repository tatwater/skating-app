/**
 * **A person's export of their support tickets reads what it can, and never past its budget** (B06).
 * A message's worst case grew to an emailed one's 77 KiB, but notes and replies are as short as they
 * ever were: each page of a ticket's messages is sized by the worst case of what the budget has left
 * (so no read can pass it) and settled at what it really read (`ReadBudget.takeWeighed`), so the
 * export pages on while real bytes remain.
 *
 * - 300 short replies on one ticket: all of them. Before the settle, the worst-case count stopped it
 *   at 105 (`floor((8 MiB − the ticket) / 78,407) − 1`) and said it was capped.
 * - Messages at the row maximum: cut exactly where the arithmetic says, and capped.
 * - For any sizes, ties and budget: the bytes really read never pass the budget, the messages come
 *   in index order with none skipped or repeated, and a cut is always said.
 */

import {
  MAX_ATTACHMENT_FILENAME_LENGTH,
  MAX_ATTACHMENT_TYPE_LENGTH,
  MAX_DROPPED_ATTACHMENTS,
  MAX_EMAIL_ADDRESS_LENGTH,
  MAX_INBOUND_BODY_LENGTH,
  MAX_STORED_MESSAGE_ID_LENGTH,
} from '@skating/core';
import { getDocumentSize } from 'convex/values';
import { convexTest } from 'convex-test';
import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import type { Doc, Id } from './_generated/dataModel';
import type { QueryCtx } from './_generated/server';
import { ReadBudget, ROW_MAX } from './lib/readBudget';
import {
  EXPORT_MESSAGES_READ,
  EXPORT_SUPPORT_BUDGET,
  exportMessagesOf,
  exportTicketsOf,
} from './lib/supportThread';
import schema from './schema';

const modules = import.meta.glob('./**/*.*s');

const SUBJECT = 'export-skater';
const heavy = (n: number) => '€'.repeat(n);

async function world() {
  const t = convexTest(schema, modules);
  const ticketId = await t.run((ctx) =>
    ctx.db.insert('supportTickets', {
      clerkUserId: SUBJECT,
      category: 'bug',
      body: 'The map is blank',
      status: 'open',
      createdAt: 1_000,
    }),
  );
  return { t, ticketId };
}

/** `ctx` with every `supportMessages` read counted: the rows, pages and bytes it really returned. */
function counted(ctx: QueryCtx) {
  const seen = { messages: 0, pages: 0, bytes: 0 };
  const wrap = <Q extends object>(q: Q, table: string): Q =>
    new Proxy(q, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          const out = value.apply(target, args);
          if (prop === 'take') {
            return (out as Promise<object[]>).then((rows) => {
              seen.bytes += rows.reduce((sum, row) => sum + getDocumentSize(row as never), 0);
              if (table === 'supportMessages') {
                seen.messages += rows.length;
                seen.pages++;
              }
              return rows;
            });
          }
          return out !== null && typeof out === 'object' ? wrap(out, table) : out;
        };
      },
    });
  const db = new Proxy(ctx.db, {
    get(target, prop) {
      if (prop === 'query') return (table: string) => wrap(target.query(table as never), table);
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { ctx: { ...ctx, db } as QueryCtx, seen };
}

describe('a person’s export of their tickets', () => {
  test('300 short replies on one ticket: every one exported, not the 105 a worst-case count allowed', async () => {
    const { t, ticketId } = await world();
    const author = await t.run((ctx) =>
      ctx.db.insert('profiles', {
        clerkUserId: 'staff',
        displayName: 'Staff',
        username: 'staff',
        driveTimePrefMinutes: 60,
        profileVisibility: 'public',
        notificationPrefs: {
          activityDetected: true,
          bountyRequest: true,
          hazardConfirmation: true,
          bountyAnswered: true,
          reportRated: true,
          reportCommented: true,
          contentFlagResolved: true,
          favoriteReport: true,
          nearbyReportDigest: false,
          greatReportNearby: false,
          moderatorDecision: false,
          supportEmailReceived: false,
        },
        dateOfBirth: Date.UTC(1990, 0, 1),
        reputationPoints: 0,
        role: 'admin',
        status: 'active',
        createdAt: 0,
      }),
    );
    await t.run(async (ctx) => {
      for (let i = 0; i < 300; i++) {
        await ctx.db.insert('supportMessages', {
          ticketId,
          kind: 'reply',
          authorId: author,
          body: `Reply ${i}: thanks, we are looking into it.`,
          createdAt: 2_000 + i,
          status: 'sent',
          sendAfter: 2_000 + i,
          sentAt: 2_000 + i,
        });
      }
    });
    await t.run(async (ctx) => {
      const ticket = (await ctx.db.get(ticketId)) as Doc<'supportTickets'>;
      // What the export allowed before its reads were settled: one page at the worst case.
      const before =
        Math.floor((EXPORT_SUPPORT_BUDGET - getDocumentSize(ticket)) / ROW_MAX.supportMessage) - 1;
      expect(before).toBe(105);
      const { ctx: c, seen } = counted(ctx);
      const { tickets, capped } = await exportTicketsOf(c, SUBJECT);
      expect(capped).toBe(false);
      expect(tickets[0]?.replies.map((r) => r.body)).toEqual(
        Array.from({ length: 300 }, (_, i) => `Reply ${i}: thanks, we are looking into it.`),
      );
      // Three pages of 106, 106 and 90: each after the first starts again at the one its last asked
      // past its room for.
      expect(seen.pages).toBe(3);
      expect(seen.messages).toBe(302);
      expect(seen.bytes).toBeLessThanOrEqual(EXPORT_SUPPORT_BUDGET);
    });
  });

  test('messages at the row maximum: cut exactly where the arithmetic says, and capped', async () => {
    const { t, ticketId } = await world();
    const N = 140;
    for (let start = 0; start < N; start += 35) {
      await t.run(async (ctx) => {
        for (let i = start; i < start + 35; i++) {
          await ctx.db.insert('supportMessages', {
            ticketId,
            kind: 'inbound',
            body: `${String(i).padStart(4, '0')}${heavy(MAX_INBOUND_BODY_LENGTH - 4)}`,
            createdAt: 2_000 + i,
            fromEmail: heavy(MAX_EMAIL_ADDRESS_LENGTH),
            emailMessageId: `<${'m'.repeat(MAX_STORED_MESSAGE_ID_LENGTH - 2)}>`,
            bodyCut: true,
            attachmentsDropped: Array.from({ length: MAX_DROPPED_ATTACHMENTS }, () => ({
              filename: heavy(MAX_ATTACHMENT_FILENAME_LENGTH),
              contentType: heavy(MAX_ATTACHMENT_TYPE_LENGTH),
              size: Number.MAX_SAFE_INTEGER,
            })),
          });
        }
      });
    }
    const { ticketSize, S } = await t.run(async (ctx) => {
      const ticket = (await ctx.db.get(ticketId)) as Doc<'supportTickets'>;
      const one = (await ctx.db
        .query('supportMessages')
        .withIndex('by_ticket_created', (q) => q.eq('ticketId', ticketId))
        .first()) as Doc<'supportMessages'>;
      return { ticketSize: getDocumentSize(ticket), S: getDocumentSize(one) };
    });
    const R = ROW_MAX.supportMessage;
    // Every row weighs the same, within 8 KiB of the row maximum.
    expect(S).toBeLessThanOrEqual(R);
    expect(R - S).toBeLessThan(8 * 1024);
    // The arithmetic: each page asks one past what the budget holds at the worst, then is charged
    // the rows' real weight; the export stops once not two more worst cases fit.
    let left = EXPORT_SUPPORT_BUDGET - ticketSize;
    let expected = 0;
    for (;;) {
      const room = Math.min(EXPORT_MESSAGES_READ - expected, Math.floor(left / R) - 1);
      if (room <= 0) break;
      left -= (room + 1) * S; // N is past every page here, so each comes back full
      expected += room;
    }
    expect(expected).toBe(115);
    expect(N).toBeGreaterThan(expected + 1);
    await t.run(async (ctx) => {
      const { ctx: c, seen } = counted(ctx);
      const { tickets, capped } = await exportTicketsOf(c, SUBJECT);
      expect(capped).toBe(true);
      expect(tickets).toHaveLength(1);
      // Read and kept: the first `expected`, plus one past each page's room to learn there was more.
      expect(seen.messages - seen.pages).toBe(expected);
      expect(seen.bytes).toBeLessThanOrEqual(EXPORT_SUPPORT_BUDGET);
    });
    // And what was kept is exactly the oldest `expected`, in order.
    await t.run(async (ctx) => {
      const budget = new ReadBudget(EXPORT_SUPPORT_BUDGET - ticketSize);
      const kept = await exportMessagesOf(ctx, budget, ticketId, EXPORT_MESSAGES_READ);
      expect(kept.capped).toBe(true);
      expect(kept.messages.map((m) => Number(m.body.slice(0, 4)))).toEqual(
        Array.from({ length: expected }, (_, i) => i),
      );
    });
  });
});

// ── For any sizes, ties and budget ─────────────────────────────────────────────────────────────

type Row = Doc<'supportMessages'>;

/**
 * An in-memory `supportMessages` over `by_ticket_created` — `eq`, then `gt` on the next field, as the
 * export's cursor asks — counting the bytes of every row a `take` returns.
 */
function memoryCtx(rows: readonly Row[]) {
  const sorted = [...rows].sort(
    (a, b) => a.createdAt - b.createdAt || a._creationTime - b._creationTime,
  );
  const log = { bytes: 0, overBudget: false };
  const ctx = {
    db: {
      query: () => ({
        withIndex: (_name: string, range: (q: unknown) => unknown) => {
          const tests: ((r: Row) => boolean)[] = [];
          const q = {
            eq(field: keyof Row, value: unknown) {
              tests.push((r) => r[field] === value);
              return q;
            },
            gt(field: keyof Row, value: number) {
              tests.push((r) => (r[field] as number) > value);
              return q;
            },
          };
          range(q);
          return {
            take: async (n: number) => {
              const out = sorted.filter((r) => tests.every((ok) => ok(r))).slice(0, n);
              log.bytes += out.reduce((sum, r) => sum + getDocumentSize(r), 0);
              return out;
            },
          };
        },
      }),
    },
  } as unknown as QueryCtx;
  return { ctx, log, sorted };
}

test('for any sizes, ties and budget: never past the budget, in order, and a cut is always said', async () => {
  const ticketId = 'tickets|1' as Id<'supportTickets'>;
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({
          units: fc.integer({ min: 0, max: MAX_INBOUND_BODY_LENGTH }),
          heavy: fc.boolean(),
          at: fc.integer({ min: 0, max: 12 }),
        }),
        { maxLength: 60 },
      ),
      fc.integer({ min: 0, max: 40 * ROW_MAX.supportMessage }),
      fc.integer({ min: 0, max: 80 }),
      async (specs, start, limit) => {
        const rows = specs.map(
          (s, i): Row => ({
            _id: `messages|${String(i).padStart(4, '0')}` as Id<'supportMessages'>,
            _creationTime: 10_000 + i,
            ticketId,
            kind: 'inbound',
            body: (s.heavy ? '€' : 'x').repeat(s.units),
            createdAt: s.at,
          }),
        );
        const { ctx, log, sorted } = memoryCtx(rows);
        const budget = new ReadBudget(start);
        const { messages, capped } = await exportMessagesOf(ctx, budget, ticketId, limit);
        // Never past what the budget started with, in bytes really read.
        expect(log.bytes).toBeLessThanOrEqual(start);
        expect(start - budget.bytes).toBe(log.bytes);
        // The oldest first, none skipped or repeated, never past the limit.
        expect(messages).toEqual(sorted.slice(0, messages.length));
        expect(messages.length).toBeLessThanOrEqual(limit);
        // A cut is always said; and it stops only when not two more worst cases fit, or at the limit.
        if (messages.length < sorted.length) expect(capped).toBe(true);
        if (!capped) expect(messages.length).toBe(sorted.length);
        if (capped && messages.length < limit) {
          expect(budget.rows('supportMessage')).toBeLessThanOrEqual(1);
        }
      },
    ),
    { numRuns: 300 },
  );
});
