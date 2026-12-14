/**
 * **The Support lane's staff email: at most one an hour, to every staff member** (the founder's
 * answer of 2026-12-14, amending D38's "every new ticket"). Safety tickets stay immediate.
 *
 * ## How the hour works
 *
 * The lane's whole state is one instant, the `dailyThrottle` row `supportLane`'s `until`: the end of
 * the window that is open. There is no pending count; a window's tickets are counted from the
 * `by_created_at` index when it closes.
 *
 * - **A ticket after quiet** (no window open) opens one: it is mailed at once as "1 new in
 *   Support", `until` is set an hour out, and a *window close* is scheduled for then, carrying the
 *   window's start and the ticket it announced.
 * - **A ticket while a window is open** does nothing. The close will count it.
 * - **The close** counts the window's tickets — created at or after its start, not the one already
 *   announced, not a safety ticket, not a seeded one — in one bounded read. More than none: one email
 *   with the count, and a new window from now. None: the window ends and `until` is removed.
 *
 * So no two lane emails are less than an hour apart, and every ticket that does not open a window is
 * counted by the close of the window it arrived in (`supportDigest.test.ts` holds both as a property).
 *
 * ## Why the close is a mutation, and what if it is late or lost
 *
 * A scheduled mutation runs exactly once, so the close is one (`operatorAlerts.closeSupportWindow`)
 * and only the email it schedules is an action. It can still run late, so a ticket that finds the
 * window past its end holds for {@link SUPPORT_WINDOW_LATE_MS} more, for the close that is due: were it
 * to open a new window instead, the late close would count that window's tickets too and two emails
 * would go out moments apart. Past that grace the close is taken as lost — the next ticket opens a
 * fresh window, and the lost window's held tickets go uncounted (logged). A close that finds the lane
 * held by a newer window than its own does nothing.
 *
 * ## The read and its edges
 *
 * The close reads from the window's start with no upper bound, so a ticket written while the close
 * runs conflicts with it and one of them retries: none slips between the count and the next window.
 * The next window starts at the close's own time, so a ticket stamped in that very millisecond can be
 * counted twice, never missed. The read is capped ({@link SUPPORT_WINDOW_COUNT_CAP}); past it the
 * email says "200+".
 *
 * ## What the email carries
 *
 * Counts, the count by topic and a link to the Support lane — never a ticket's text, a name or an
 * address. A safety ticket's own email keeps what it always carried (who filed it, the first 200
 * characters), now to every active moderator and admin through the same fan-out.
 *
 * Seeded tickets (D287) never reach here: `support.create` returns before. A person's emailed answer
 * on an existing ticket never calls {@link noteNewSupportTicket}; an emailed new ticket will.
 */

import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { busyUntil, clearBusyUntil, setBusyUntil } from './dailyThrottle';
import { isSeedProfile } from './seedPeople';

/** A ticket's topic: the category union, so a new category is covered with no edit here. */
export type SupportCategory = Doc<'supportTickets'>['category'];

/** The `dailyThrottle` key whose `until` is the open window's end. */
export const SUPPORT_LANE_KEY = 'supportLane';

/** One window: the shortest gap between two lane emails. */
export const SUPPORT_WINDOW_MS = 60 * 60 * 1000;

/** How long past a window's end a ticket still waits for its close before taking it as lost. */
export const SUPPORT_WINDOW_LATE_MS = 10 * 60 * 1000;

/** The most tickets one close counts; past it the email says "200+". */
export const SUPPORT_WINDOW_COUNT_CAP = 200;

/** The close's read: the cap, the ticket the window opened with, and one to know there were more. */
const WINDOW_READ_LIMIT = SUPPORT_WINDOW_COUNT_CAP + 2;

/** Where the lane email's button goes. */
export const SUPPORT_LANE_PATH = '/admin/inbox?lane=support';

/** Logged when a ticket finds a window whose close never ran. */
export const SUPPORT_WINDOW_LOST_LOG =
  'Support lane: the last window never closed; its held tickets were not counted. Opening a new one.';

/** Logged when a close finds the lane held by a newer window. */
export const SUPPORT_WINDOW_STALE_LOG =
  'Support lane: a window close ran after a newer window opened; it did nothing.';

/** A new ticket, as the lane hears of it. */
export interface NewSupportTicket {
  ticketId: Id<'supportTickets'>;
  category: SupportCategory;
  /** The row's `createdAt`, stamped with this mutation's clock: the window's start, if it opens one. */
  createdAt: number;
  /** Who filed it, as one line ("From @ada"). Read only for a safety ticket's email. */
  from: string;
  /** The ticket's text. Read only for a safety ticket's email (its first 200 characters). */
  body: string;
}

/** A window's tickets, counted: how many, whether the read stopped short, and how many per topic. */
export interface LaneTally {
  count: number;
  more: boolean;
  topics: Readonly<Partial<Record<SupportCategory, number>>>;
}

/** The lane email's words. */
export interface LaneEmail {
  subject: string;
  heading: string;
  lines: string[];
}

/** What a window close did. */
export type WindowClose = 'sent' | 'quiet' | 'stale';

const HOLD_LINE =
  'Anything else that comes in within the hour arrives together in one email when the hour is up.';
const SINCE_LINE = 'Since the last email.';
const MORE_LINE = 'More than this email counted. The lane has them all.';

/** "2 feedback · 1 account": most first, then by name. */
export function topicLine(topics: LaneTally['topics']): string {
  return Object.entries(topics)
    .filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([topic, n]) => `${n} ${topic}`)
    .join(' · ');
}

/**
 * The lane email for a tally: the window's first ticket (`opened`), or what a window held. Counts and
 * topics only — it is never given a ticket's text, so it cannot carry it.
 */
export function laneEmail(tally: LaneTally, opened: boolean): LaneEmail {
  const count = `${Math.min(tally.count, SUPPORT_WINDOW_COUNT_CAP)}${tally.more ? '+' : ''}`;
  const title = `${count} new in Support`;
  const lines = [
    ...(tally.more ? [MORE_LINE] : [topicLine(tally.topics)]),
    ...(opened ? [] : [SINCE_LINE]),
    HOLD_LINE,
  ];
  return { subject: title, heading: title, lines };
}

/** The one lane email call site. */
async function scheduleLaneEmail(ctx: MutationCtx, email: LaneEmail): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    kind: 'supportDigest',
    subject: email.subject,
    heading: email.heading,
    lines: email.lines,
    deepLinkPath: SUPPORT_LANE_PATH,
  });
}

/** A safety ticket, mailed at once to every active moderator and admin, as it always read. */
async function mailSafetyTicket(ctx: MutationCtx, ticket: NewSupportTicket): Promise<void> {
  const { ticketId, category, body } = ticket;
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    kind: 'supportTicket',
    ref: `ticket:${ticketId}`,
    subject: `New ${category} ticket`,
    heading: `New support ticket · ${category}`,
    lines: [ticket.from, body.length > 200 ? `${body.slice(0, 200)}…` : body],
    // The ticket's own Inbox item (B01-5f: the old Support page is retired).
    deepLinkPath: `/admin/inbox?item=ticket:${ticketId}`,
  });
}

/**
 * **The one entry point**: a new ticket was written, in this mutation. A safety ticket is mailed at
 * once; any other opens the lane's window if none is open, or waits for the open one's close.
 */
export async function noteNewSupportTicket(
  ctx: MutationCtx,
  ticket: NewSupportTicket,
): Promise<void> {
  if (ticket.category === 'safety') {
    await mailSafetyTicket(ctx, ticket);
    return;
  }
  const now = Date.now();
  const until = await busyUntil(ctx, SUPPORT_LANE_KEY);
  if (until !== null && now < until + SUPPORT_WINDOW_LATE_MS) return;
  if (until !== null) console.warn(SUPPORT_WINDOW_LOST_LOG);
  const end = now + SUPPORT_WINDOW_MS;
  await setBusyUntil(ctx, SUPPORT_LANE_KEY, end);
  await scheduleLaneEmail(
    ctx,
    laneEmail({ count: 1, more: false, topics: { [ticket.category]: 1 } }, true),
  );
  await ctx.scheduler.runAfter(SUPPORT_WINDOW_MS, internal.operatorAlerts.closeSupportWindow, {
    until: end,
    from: ticket.createdAt,
    announced: ticket.ticketId,
  });
}

/** A window's tickets from `from` on: one bounded read, no upper bound (see the module's note). */
export async function windowTally(
  ctx: MutationCtx,
  from: number,
  announced: Id<'supportTickets'> | undefined,
): Promise<LaneTally> {
  const rows = await ctx.db
    .query('supportTickets')
    .withIndex('by_created_at', (q) => q.gte('createdAt', from))
    .take(WINDOW_READ_LIMIT);
  const topics: Partial<Record<SupportCategory, number>> = {};
  let count = 0;
  for (const row of rows) {
    if (row._id === announced || row.category === 'safety' || isSeedProfile(row.clerkUserId)) {
      continue;
    }
    count += 1;
    topics[row.category] = (topics[row.category] ?? 0) + 1;
  }
  const more = count > SUPPORT_WINDOW_COUNT_CAP || rows.length === WINDOW_READ_LIMIT;
  return { count, more, topics };
}

/** `operatorAlerts.closeSupportWindow`'s handler: count the window, mail it, open the next or end. */
export async function closeSupportWindowImpl(
  ctx: MutationCtx,
  args: { until: number; from: number; announced?: Id<'supportTickets'> },
): Promise<WindowClose> {
  if ((await busyUntil(ctx, SUPPORT_LANE_KEY)) !== args.until) {
    console.warn(SUPPORT_WINDOW_STALE_LOG);
    return 'stale';
  }
  const tally = await windowTally(ctx, args.from, args.announced);
  if (tally.count === 0) {
    await clearBusyUntil(ctx, SUPPORT_LANE_KEY);
    return 'quiet';
  }
  const now = Date.now();
  const end = now + SUPPORT_WINDOW_MS;
  await setBusyUntil(ctx, SUPPORT_LANE_KEY, end);
  await scheduleLaneEmail(ctx, laneEmail(tally, false));
  await ctx.scheduler.runAfter(SUPPORT_WINDOW_MS, internal.operatorAlerts.closeSupportWindow, {
    until: end,
    from: now,
  });
  return 'sent';
}
