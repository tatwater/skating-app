/**
 * **"Waiting on staff" for the tickets that predate it** (B06, after the first live delivery): widen →
 * deploy → backfill. Three ticket fields (`lastInboundAt`, `lastInboundFiledAt`, `lastReplyWrittenAt`)
 * and the item's `waiting` landed optional, with the `waiting:support` count beside the lane's open
 * one. Every live writer keeps them right from the deploy on; this fills them in for what came before,
 * in two passes, one chained after the other:
 *
 * 1. **Stamp** (`backfill`): every message, in `by_ticket_created` order. A sent reply offers its
 *    `createdAt` (when it was written); a person's emailed answer — inbound, not the opening email,
 *    neither an auto-reply nor a bounce — offers its arrival (`receivedAt`, else `createdAt`) and its
 *    filing (`createdAt`). Each ticket the page names is patched to the larger of what it holds and
 *    what the page offered (`lib/supportWaiting`'s stamps never move back), so a ticket whose messages
 *    span pages ends right, a re-run writes nothing, and a live write landing between pages is never
 *    undone. A failed, canceled or settling reply, a note and an auto-reply offer nothing.
 * 2. **Settle** (`settle`): every ticket is reconciled through the Inbox's one writer (`fileMember`),
 *    which writes its item's `waiting` from the rule and moves the count with it, in the same
 *    transaction. A resolved ticket is reconciled too (it never waits, and stays as it is), so a
 *    ticket reopened mid-run is right whichever lands last. Every ticket, not only the open ones: the
 *    walk is by the table, which no index on status bounds better than this.
 *
 * - **Paged and bounded:** one `paginate` a transaction. A stamp page reads at most
 *   {@link MESSAGE_PAGE} messages and at most {@link PAGE_BYTES} of them as they really weigh (a message
 *   may weigh `ROW_MAX.supportMessage`, about 77 KiB), and reads and patches at most that many tickets
 *   (each at most `ROW_MAX.supportTicket`, about 29 KiB): 2 MiB of messages and 64 × 29 KiB × 2, about
 *   3.7 MiB, of tickets, of the 16 MiB a transaction may read. A settle page reads at most
 *   {@link TICKET_PAGE} tickets, each reconciled with a handful of point reads and at most a few small
 *   writes.
 * - **Paced:** a stamp page's next waits as long as its ticket writes take at
 *   {@link WRITE_BYTES_PER_SECOND} (half S16's mutation write throughput, as `supportAccountBackfill`).
 * - **Counted, never named:** the settle pass's last page logs one line of totals — numbers only.
 *
 * Run once after the deploy: `pnpm --filter @skating/convex exec convex run
 * supportWaitingBackfill:backfill '{}'`, then `pnpm --filter @skating/convex exec convex run
 * supportWaitingBackfill:countUnfinished '{}'` until it answers `unfinished: 0` and `countDrift: 0`.
 */
import { getDocumentSize, type Infer, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  internalAction,
  internalMutation,
  internalQuery,
  type QueryCtx,
} from './_generated/server';
import {
  factsOf,
  fileMember,
  readCount,
  SUPPORT_WAITING_KEY,
  ticketSource,
} from './lib/inboxItems';
import { DOC_MAX } from './lib/readBudget';
import { answerStamps, replyStamp } from './lib/supportWaiting';

/** Messages one stamp page reads at most — and so tickets it patches at most. */
export const MESSAGE_PAGE = 64;
/** Tickets one settle page reconciles at most. */
export const TICKET_PAGE = 32;
/** What one stamp page reads of messages at most, by real weight (a page may read one past it). */
export const PAGE_BYTES = 2 * DOC_MAX;
/** The write rate the stamp pass paces itself to: half of S16's 4 MiB a second. */
export const WRITE_BYTES_PER_SECOND = 2 * DOC_MAX;

const clamp = (n: number | undefined, max: number) =>
  Math.min(Math.max(Math.floor(n ?? max), 1), max);

/** The stamps fields, as a ticket holds them. */
type Stamps = Pick<
  Doc<'supportTickets'>,
  'lastInboundAt' | 'lastInboundFiledAt' | 'lastReplyWrittenAt'
>;

/** What one message offers its ticket's stamps; `null` when it offers nothing. */
export function offerOf(m: Doc<'supportMessages'>): Stamps | null {
  if (m.kind === 'reply') return m.status === 'sent' ? { lastReplyWrittenAt: m.createdAt } : null;
  if (m.kind !== 'inbound' || m.opening === true || m.automated !== undefined) return null;
  return { lastInboundAt: m.receivedAt ?? m.createdAt, lastInboundFiledAt: m.createdAt };
}

/** `t`'s stamps with `offer` folded in, each kept at its newest (the live writers' own rule). */
function folded(t: Stamps, offer: Stamps): Stamps {
  let next: Stamps = { ...t };
  if (offer.lastInboundAt !== undefined && offer.lastInboundFiledAt !== undefined) {
    next = {
      ...next,
      ...answerStamps(next, {
        arrivedAt: offer.lastInboundAt,
        filedAt: offer.lastInboundFiledAt,
      }),
    };
  }
  if (offer.lastReplyWrittenAt !== undefined) {
    next = { ...next, ...(replyStamp(next, offer.lastReplyWrittenAt) ?? {}) };
  }
  return next;
}

/** The fields of `after` that differ from `before`: the patch, or `null` when there is none. */
function stampPatch(before: Stamps, after: Stamps): Partial<Stamps> | null {
  const patch: Partial<Stamps> = {};
  for (const k of ['lastInboundAt', 'lastInboundFiledAt', 'lastReplyWrittenAt'] as const) {
    if (after[k] !== before[k]) patch[k] = after[k];
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/** One page of messages, folded by ticket: what each ticket the page offers anything to should hold. */
function offersByTicket(messages: Doc<'supportMessages'>[]): Map<Id<'supportTickets'>, Stamps> {
  const out = new Map<Id<'supportTickets'>, Stamps>();
  for (const m of messages) {
    const offer = offerOf(m);
    if (offer === null) continue;
    out.set(m.ticketId, folded(out.get(m.ticketId) ?? {}, offer));
  }
  return out;
}

const messagesPage = (ctx: QueryCtx, cursor: string | null | undefined, pageSize?: number) =>
  ctx.db
    .query('supportMessages')
    .withIndex('by_ticket_created')
    .paginate({
      cursor: cursor ?? null,
      numItems: clamp(pageSize, MESSAGE_PAGE),
      maximumBytesRead: PAGE_BYTES,
    });

const totalsValidator = v.object({
  pages: v.number(),
  messages: v.number(),
  stamped: v.number(),
  tickets: v.number(),
  settled: v.number(),
});
type Totals = Infer<typeof totalsValidator>;
const NO_TOTALS: Totals = { pages: 0, messages: 0, stamped: 0, tickets: 0, settled: 0 };

/**
 * **The stamp pass**: one page of messages, its tickets' stamps moved up to what it offers, then the
 * next page — and after the last, the settle pass. `pageSize` is a test seam (clamped).
 */
export const backfill = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
    totals: v.optional(totalsValidator),
  },
  handler: async (ctx, { cursor, pageSize, totals }) => {
    const page = await messagesPage(ctx, cursor, pageSize);
    const run: Totals = { ...(totals ?? NO_TOTALS) };
    run.pages++;
    run.messages += page.page.length;
    let written = 0;
    for (const [ticketId, offer] of offersByTicket(page.page)) {
      const ticket = await ctx.db.get(ticketId);
      if (ticket === null) continue;
      const patch = stampPatch(ticket, folded(ticket, offer));
      if (patch === null) continue;
      await ctx.db.patch(ticketId, patch);
      const { _id, _creationTime, ...fields } = ticket;
      written += getDocumentSize({ ...fields, ...patch });
      run.stamped++;
    }
    if (!page.isDone) {
      const wait = Math.ceil((written / WRITE_BYTES_PER_SECOND) * 1000);
      await ctx.scheduler.runAfter(wait, internal.supportWaitingBackfill.backfill, {
        cursor: page.continueCursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
        totals: run,
      });
    } else {
      await ctx.scheduler.runAfter(0, internal.supportWaitingBackfill.settle, {
        cursor: null,
        ...(pageSize !== undefined ? { pageSize } : {}),
        totals: run,
      });
    }
    return { scanned: page.page.length, isDone: page.isDone, totals: run };
  },
});

/**
 * **The settle pass**: one page of tickets, each reconciled into its item (which writes `waiting` and
 * moves the count), then the next page. The last page logs the run's totals.
 */
export const settle = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
    pageSize: v.optional(v.number()),
    totals: v.optional(totalsValidator),
  },
  handler: async (ctx, { cursor, pageSize, totals }) => {
    const page = await ctx.db.query('supportTickets').paginate({
      cursor: cursor ?? null,
      numItems: clamp(pageSize, TICKET_PAGE),
    });
    const run: Totals = { ...(totals ?? NO_TOTALS) };
    run.pages++;
    run.tickets += page.page.length;
    const now = Date.now();
    for (const ticket of page.page) {
      const outcome = await fileMember(ctx, ticketSource(ticket._id), { now });
      if (outcome !== 'unchanged' && outcome !== 'none') run.settled++;
    }
    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.supportWaitingBackfill.settle, {
        cursor: page.continueCursor,
        ...(pageSize !== undefined ? { pageSize } : {}),
        totals: run,
      });
    } else {
      // Numbers only: never an address, a name, a word or an id.
      console.log(
        `supportWaitingBackfill: done — ${run.pages} pages, ${run.messages} messages, ${run.stamped} ticket stamps moved, ${run.tickets} tickets, ${run.settled} items settled`,
      );
    }
    return { scanned: page.page.length, isDone: page.isDone, totals: run };
  },
});

/** One page of messages: how many offer their ticket a stamp it doesn't hold yet. */
export const unstampedPage = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())), pageSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, pageSize }) => {
    const page = await messagesPage(ctx, cursor, pageSize);
    let unfinished = 0;
    for (const [ticketId, offer] of offersByTicket(page.page)) {
      const ticket = await ctx.db.get(ticketId);
      if (ticket !== null && stampPatch(ticket, folded(ticket, offer)) !== null) unfinished++;
    }
    return {
      scanned: page.page.length,
      unfinished,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/**
 * One page of tickets: how many have an item whose `waiting` is not what the rule says, and how many
 * of them wait (an open item marked `waiting`), for the count's check.
 */
export const unsettledPage = internalQuery({
  args: { cursor: v.optional(v.union(v.string(), v.null())), pageSize: v.optional(v.number()) },
  handler: async (ctx, { cursor, pageSize }) => {
    const page = await ctx.db.query('supportTickets').paginate({
      cursor: cursor ?? null,
      numItems: clamp(pageSize, TICKET_PAGE),
    });
    let unfinished = 0;
    let waiting = 0;
    for (const ticket of page.page) {
      const member = await ctx.db
        .query('inboxItemMembers')
        .withIndex('by_source', (q) =>
          q.eq('sourceTable', 'supportTickets').eq('sourceId', ticket._id),
        )
        .first();
      const item = member ? await ctx.db.get(member.itemId) : null;
      if (item === null) continue;
      const facts = await factsOf(ctx, ticketSource(ticket._id));
      if (item.status === 'open' && item.waiting !== facts?.waiting) unfinished++;
      if (item.status === 'open' && item.waiting === true) waiting++;
    }
    return {
      scanned: page.page.length,
      unfinished,
      waiting,
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** The lane's stored count of tickets that wait on staff. */
export const storedWaiting = internalQuery({
  args: {},
  handler: (ctx) => readCount(ctx, SUPPORT_WAITING_KEY),
});

type Page = { scanned: number; unfinished: number; continueCursor: string; isDone: boolean };

/**
 * **The check the rollout waits for:** every page of {@link unstampedPage} and of
 * {@link unsettledPage}, summed — each its own bounded query. `unfinished: 0` means every ticket holds
 * the stamps its messages offer and every item's `waiting` is the rule's; `countDrift` is the stored
 * `waiting:support` count less the items that wait, `0` once it is right.
 */
export const countUnfinished = internalAction({
  args: { pageSize: v.optional(v.number()) },
  handler: async (
    ctx,
    { pageSize },
  ): Promise<{
    pages: number;
    messages: number;
    tickets: number;
    unfinished: number;
    waiting: number;
    countDrift: number;
  }> => {
    const size = pageSize !== undefined ? { pageSize } : {};
    let pages = 0;
    let messages = 0;
    let tickets = 0;
    let unfinished = 0;
    let waiting = 0;
    let cursor: string | null = null;
    for (;;) {
      const page: Page = await ctx.runQuery(internal.supportWaitingBackfill.unstampedPage, {
        cursor,
        ...size,
      });
      pages++;
      messages += page.scanned;
      unfinished += page.unfinished;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    cursor = null;
    for (;;) {
      const page: Page & { waiting: number } = await ctx.runQuery(
        internal.supportWaitingBackfill.unsettledPage,
        { cursor, ...size },
      );
      pages++;
      tickets += page.scanned;
      unfinished += page.unfinished;
      waiting += page.waiting;
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    const stored: number = await ctx.runQuery(internal.supportWaitingBackfill.storedWaiting, {});
    return { pages, messages, tickets, unfinished, waiting, countDrift: stored - waiting };
  },
});
