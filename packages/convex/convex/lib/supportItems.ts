/**
 * **The support queue, read from the Inbox's small rows** (B06): how many tickets wait, the oldest,
 * and which were filed or resolved in a span, without reading a ticket.
 *
 * A ticket row carries its body and its context, about 29 KB at worst (`ROW_MAX.supportTicket`; an
 * emailed ticket's full text lives on its opening message, D440), and email lets a stranger file 150
 * a day that stay open until staff resolve them. So a read that counted tickets by reading them
 * (Keeping up's 2,002, a rollup's 5,000) could pass Convex's 16 MiB a transaction with a few hundred.
 * Each ticket has exactly one Inbox
 * item instead (`lib/inboxItems`, key `ticket:<id>`), about half a kilobyte (`ROW_MAX.supportItem`),
 * which its one writer keeps in step with the ticket in the same transaction:
 *
 * - `status`: `open` while the ticket is `open` or `in_progress`, `decided` once it is `resolved`;
 *   a reopen opens the same item again, clearing its decision;
 * - `facet`: the ticket's `category`, `feedback` included;
 * - `filedAt` and `rankKey` (the support lane ranks by filing alone): the ticket's `createdAt`;
 * - `decidedAt`: the ticket's `resolvedAt`.
 *
 * Every ticket is filed so, whatever its door or its filer: `support.create` (the seed's tickets
 * too), the backfill for tickets older than the Inbox, and the drift repair for any that went wrong.
 * An erased ticket leaves its item. So the queue counted here is the queue the Inbox shows.
 */

import { INBOX_LANE_ORDER } from '@skating/core';
import type { Doc } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { readCount } from './inboxItems';

/** The support lane's place in the Inbox's indexes. */
const SUPPORT = INBOX_LANE_ORDER.support;

/** How many tickets wait (`open` or `in_progress`): the Inbox's own count, moved with its items. */
export function waitingTicketCount(ctx: QueryCtx): Promise<number> {
  return readCount(ctx, 'open:support');
}

/** The tickets waiting, oldest filed first, at most `n`. */
export function waitingTicketItems(ctx: QueryCtx, n: number): Promise<Doc<'inboxItems'>[]> {
  return ctx.db
    .query('inboxItems')
    .withIndex('by_status_lane_rank', (q) => q.eq('status', 'open').eq('laneOrder', SUPPORT))
    .take(n);
}

/**
 * The tickets resolved at or after `from` (and before `to`, when given), at most `n`. A decided item
 * always carries `decidedAt`, and the range carries its lower bound besides: the index is on an
 * optional field, so a bare range would also match any row lacking it, which sorts first.
 */
export function resolvedTicketItems(
  ctx: QueryCtx,
  n: number,
  from: number,
  to?: number,
): Promise<Doc<'inboxItems'>[]> {
  return ctx.db
    .query('inboxItems')
    .withIndex('by_lane_status_decided', (q) => {
      const since = q.eq('laneOrder', SUPPORT).eq('status', 'decided').gte('decidedAt', from);
      return to === undefined ? since : since.lt('decidedAt', to);
    })
    .take(n);
}

/**
 * The tickets filed in `[from, to)`, waiting or resolved, at most `n` in all: the waiting ones first,
 * then the resolved ones to what is left, so `n` bounds the read as one range's `take(n)` did.
 */
export async function ticketItemsFiled(
  ctx: QueryCtx,
  n: number,
  from: number,
  to: number,
): Promise<Doc<'inboxItems'>[]> {
  const out: Doc<'inboxItems'>[] = [];
  for (const status of ['open', 'decided'] as const) {
    const left = n - out.length;
    if (left <= 0) break;
    out.push(
      ...(await ctx.db
        .query('inboxItems')
        .withIndex('by_status_lane_rank', (q) =>
          q.eq('status', status).eq('laneOrder', SUPPORT).gte('rankKey', from).lt('rankKey', to),
        )
        .take(left)),
    );
  }
  return out;
}
