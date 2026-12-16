/**
 * **The Support lane's staff email: at most one an hour, to every staff member** (the founder's
 * answer of 2026-12-14, amending D38's "every new ticket"). Safety tickets stay immediate, up to a
 * bound.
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
 *   announced, not a safety ticket that was mailed at once, not a seeded one — in one bounded read.
 *   More than none, or a read that stopped short: one email with the count, and a new window from
 *   now. None: the window ends and `until` is removed.
 *
 * So no two lane emails are less than an hour apart, and every ticket that does not open a window is
 * counted by the close of the window it arrived in (`supportDigest.property.test.ts` holds both).
 *
 * ## A safety ticket: at once, up to a bound for the lane
 *
 * A safety ticket is mailed at once to every staff member, with who filed it ("From Sam Rivera";
 * a member's ticket only), when, and a short excerpt of its words (D441) — unless
 * {@link SUPPORT_SAFETY_IMMEDIATE_MAX} safety tickets were already mailed at once in the last hour.
 * The filer picks the category, so without the bound every account could send five
 * emails an hour to every staff member by calling everything "safety". Past it the ticket is marked
 * `heldForLane` and goes the way of any other ticket: it opens the window or waits for the open one's
 * close, which counts it, and the lane email's topic line names safety first ("3 safety · 1 bug") so
 * nobody reads it as routine. The bound is counted from `by_status_category` (one bounded read per
 * status, over the last hour by `_creationTime`); a read that fills before it can tell holds the
 * ticket, so a flood can only make the lane hold more, never mail more.
 *
 * ## Why the close is a mutation, and what if it is late or lost
 *
 * A scheduled mutation runs exactly once, so the close is one (`operatorAlerts.closeSupportWindow`)
 * and only the email it schedules is an action. It can still run late, so a ticket that finds the
 * window past its end holds for {@link SUPPORT_WINDOW_LATE_MS} more, for the close that is due: a
 * slightly late close is late, not lost. Were the ticket to open a fresh window instead, the late
 * close would find the lane held by that newer window and do nothing, and the old window's held
 * tickets would go uncounted. Past the grace the close is taken as lost — the next ticket opens a
 * fresh window, and the lost window's held tickets go uncounted (logged). A close that finds the lane
 * held by a newer window than its own does nothing.
 *
 * ## The read and its edges
 *
 * The close reads from the window's start with no upper bound, so a ticket written while the close
 * runs conflicts with it and one of them retries: none slips between the count and the next window.
 * The next window starts at the close's own time, so a ticket stamped in that very millisecond can be
 * counted twice, never missed. The read is capped ({@link SUPPORT_WINDOW_COUNT_CAP} counted, plus
 * the announced ticket and one to know there were more). A read that stops short — more than the
 * cap, or rows it does not count (seeded tickets) filling it — always sends and opens the next
 * window: "N+ new in Support" with what it counted, or, having counted none, "More new in Support
 * than this email counted". A quiet close is only ever a read that saw everything.
 *
 * ## What the email carries
 *
 * Counts, the count by topic, and up to {@link SUPPORT_EMAIL_TICKETS} tickets — the window's first by
 * filing time, the rest as "And N more." — each as its topic, whether it came from a signed-in member
 * or by email, and a short excerpt of its words, quoted (D441, amending D436's "never a ticket's
 * text"). The lines we add never carry a name, a username or an address. The excerpt is the person's
 * own words, so it can hold a name they wrote, cleaned by `staffExcerpt` (`@skating/core`), which
 * turns every link into "[link]", every address into "[address]" and every phone number into
 * "[number]", and stops at 200 characters. Then a link to the Support lane. A safety ticket's own email
 * carries its one ticket's excerpt under the line it leads with, who filed it ("From Sam Rivera"),
 * to every active moderator and admin through the same fan-out — or, with nobody on staff to mail, to the operator
 * address (`operatorAlerts.broadcastToStaff`). An emailed ticket has no such line: no address is
 * ever mailed.
 *
 * The excerpt is cut from the ticket row's own `body` — an app ticket's words, or an emailed ticket's
 * opening excerpt (its new words, quoted tail left out; D440) — so it costs no read: the close
 * already holds the rows, and a new ticket's caller holds its words. It is made here, in the
 * mutation, so the scheduled email's arguments only ever carry cleaned text, at most three of them.
 *
 * A ticket an admin's Erase is running on (`lib/supportLookups.isErasing`) is skipped by the close
 * like a seeded one: not counted, its words never quoted. Both emails that announce a ticket at
 * once are scheduled in the transaction that writes it, with its words already in their arguments,
 * so no Erase can come between.
 *
 * Seeded tickets (D287) never reach here: `support.create` returns before. A person's emailed answer
 * on an existing ticket never calls {@link noteNewSupportTicket}; an emailed new ticket will.
 */

import { staffExcerpt } from '@skating/core';
import type { StaffContent } from '@skating/email';
import { internal } from '../_generated/api';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { busyUntil, clearBusyUntil, setBusyUntil } from './dailyThrottle';
import { SUPPORT_STATUSES } from './enums';
import { isSeedProfile } from './seedPeople';
import { safetyTicketAlert, supportLaneAlert } from './staffAlerts';
import { isErasing } from './supportLookups';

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

/**
 * The most safety tickets mailed at once in any rolling hour, the lane as a whole; past it a safety
 * ticket waits for the lane email (see the module's note: the filer picks the category).
 */
export const SUPPORT_SAFETY_IMMEDIATE_MAX = 10;

/** The rolling hour the bound counts over. */
export const SUPPORT_SAFETY_HOUR_MS = 60 * 60 * 1000;

/**
 * The bound's read, every status together: the last hour's safety tickets, mailed and held. Five
 * times the bound, so held ones rarely crowd it out; a read that fills before reaching the bound
 * holds the ticket all the same.
 */
const SAFETY_READ_LIMIT = SUPPORT_SAFETY_IMMEDIATE_MAX * 5;

/**
 * The close's read: the cap, the ticket the window opened with, and one to know there were more.
 * Whole ticket rows, in one mutation — safe only while that many worst-case rows
 * (`ROW_MAX.supportTicket`) fit the transaction's budget, which `supportEmailModel.test.ts` pins.
 */
export const WINDOW_READ_LIMIT = SUPPORT_WINDOW_COUNT_CAP + 2;

/** The most tickets one lane email shows; past them it says "And N more." */
export const SUPPORT_EMAIL_TICKETS = 3;

/** Where the lane email's button goes. */
export const SUPPORT_LANE_PATH = '/admin/inbox?lane=support';

/** Logged when a ticket finds a window whose close never ran. */
export const SUPPORT_WINDOW_LOST_LOG =
  'Support lane: the last window never closed; its held tickets were not counted. Opening a new one.';

/** Logged when a safety ticket is past the hour's bound on immediate emails and waits for the lane. */
export const SUPPORT_SAFETY_HELD_LOG =
  'Support lane: a safety ticket is past the hour’s bound on immediate emails; the lane email will count it.';

/** Logged when a close finds the lane held by a newer window. */
export const SUPPORT_WINDOW_STALE_LOG =
  'Support lane: a window close ran after a newer window opened; it did nothing.';

/** How a ticket came in, as a staff email may say it: never who. */
export type TicketOrigin = 'member' | 'email';

/** A new ticket, as the lane hears of it. */
export interface NewSupportTicket {
  ticketId: Id<'supportTickets'>;
  category: SupportCategory;
  /** The row's `createdAt`, stamped with this mutation's clock: the window's start, if it opens one. */
  createdAt: number;
  origin: TicketOrigin;
  /**
   * Who filed it, by name ("Sam Rivera"), for a signed-in member's ticket; read only for a safety
   * ticket's own email. An emailed ticket has none: its sender's address is never mailed.
   */
  fromName?: string;
  /** The row's `body`, as written: the excerpt is cut from it here. */
  body: string;
}

/** One ticket as a staff email shows it: its topic, how it came in, its words cleaned and cut. */
export interface TicketGlimpse {
  category: SupportCategory;
  origin: TicketOrigin;
  /** `staffExcerpt`'s, never the raw words. */
  excerpt: string;
}

/**
 * A window's tickets, counted: how many, whether the read stopped short, how many per topic, and the
 * first {@link SUPPORT_EMAIL_TICKETS} of those counted, by filing time.
 */
export interface LaneTally {
  count: number;
  more: boolean;
  topics: Readonly<Partial<Record<SupportCategory, number>>>;
  tickets: readonly TicketGlimpse[];
}

/** What a window close did. */
export type WindowClose = 'sent' | 'quiet' | 'stale';

const HOLD_LINE =
  'Anything else that comes in within the hour arrives together in one email when the hour is up.';
const SINCE_LINE = 'Since the last email.';
const MORE_LINE = 'More than this email counted. The lane has them all.';
const MORE_TITLE = 'More new in Support than this email counted';
const ALL_LINE = 'The lane has them all.';

/** A ticket's glimpse, its excerpt cut from its words. */
export function glimpseOf(ticket: {
  category: SupportCategory;
  origin: TicketOrigin;
  body: string;
}): TicketGlimpse {
  return { category: ticket.category, origin: ticket.origin, excerpt: staffExcerpt(ticket.body) };
}

/** How a ticket row came in. */
export function originOf(row: Pick<Doc<'supportTickets'>, 'origin'>): TicketOrigin {
  return row.origin === 'email' ? 'email' : 'member';
}

/** "And 2 more." — the counted tickets the email did not show ("And 197+ more." past the cap). */
export function andMoreLine(rest: number, more: boolean): string {
  return `And ${rest}${more ? '+' : ''} more.`;
}

/**
 * "3 safety · 2 feedback · 1 account": safety first whatever its count (a held safety ticket must not
 * read as routine), then most first, then by name.
 */
export function topicLine(topics: LaneTally['topics']): string {
  const safetyFirst = (topic: string) => (topic === 'safety' ? 0 : 1);
  return Object.entries(topics)
    .filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] > 0)
    .sort(
      (a, b) => safetyFirst(a[0]) - safetyFirst(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]),
    )
    .map(([topic, n]) => `${n} ${topic}`)
    .join(' · ');
}

/**
 * The lane email for a tally: the window's first ticket (`opened`), or what a window held since the
 * last email (`since`, when it went). Counts, topics and up to {@link SUPPORT_EMAIL_TICKETS}
 * glimpses — it is given excerpts, never a ticket's words, so it cannot carry more of them. A read
 * that stopped short (`more`) says "N+" with the topics it counted, or, having counted none, says
 * only that there is more than it counted.
 */
export function laneEmail(tally: LaneTally, opened: boolean, since?: number): StaffContent {
  const counted = Math.min(tally.count, SUPPORT_WINDOW_COUNT_CAP);
  const none = tally.more && counted === 0;
  const title = none ? MORE_TITLE : `${counted}${tally.more ? '+' : ''} new in Support`;
  const shown = none ? [] : tally.tickets.slice(0, Math.min(SUPPORT_EMAIL_TICKETS, counted));
  const rest = counted - shown.length;
  const lede = [
    ...(opened ? [] : [SINCE_LINE]),
    ...(none ? [ALL_LINE] : tally.more ? [MORE_LINE] : []),
    HOLD_LINE,
  ].join(' ');
  return supportLaneAlert({
    title,
    lede,
    topics: none ? null : topicLine(tally.topics) || null,
    ...(opened || since === undefined ? {} : { since }),
    tickets: shown,
    ...(shown.length > 0 && rest > 0 ? { andMore: andMoreLine(rest, tally.more) } : {}),
    path: SUPPORT_LANE_PATH,
  });
}

/** The one lane email call site. */
async function scheduleLaneEmail(ctx: MutationCtx, email: StaffContent): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    kind: 'supportDigest',
    hud: email,
  });
}

/**
 * Whether the lane has already mailed {@link SUPPORT_SAFETY_IMMEDIATE_MAX} safety tickets at once in
 * the last hour — or cannot tell, its bounded read having filled first. `self` (the ticket just
 * written, in this mutation) is not counted; nor is a held one or a seeded one.
 */
export async function safetyAtBound(
  ctx: MutationCtx,
  self: Id<'supportTickets'>,
  now: number,
): Promise<boolean> {
  let mailed = 0;
  let read = 0;
  for (const status of SUPPORT_STATUSES) {
    const rows = await ctx.db
      .query('supportTickets')
      .withIndex('by_status_category', (q) =>
        q
          .eq('status', status)
          .eq('category', 'safety')
          .gte('_creationTime', now - SUPPORT_SAFETY_HOUR_MS),
      )
      .take(SAFETY_READ_LIMIT - read);
    read += rows.length;
    for (const row of rows) {
      if (row._id === self || row.heldForLane === true || isSeedProfile(row.clerkUserId)) continue;
      mailed += 1;
    }
    if (mailed >= SUPPORT_SAFETY_IMMEDIATE_MAX || read >= SAFETY_READ_LIMIT) return true;
  }
  return false;
}

/**
 * A safety ticket, mailed at once to every active moderator and admin: who filed it (a member's
 * ticket only), when, and its excerpt (D441).
 */
async function mailSafetyTicket(ctx: MutationCtx, ticket: NewSupportTicket): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.operatorAlerts.broadcastToStaff, {
    kind: 'supportTicket',
    ref: `ticket:${ticket.ticketId}`,
    hud: safetyTicketAlert({
      ticketId: ticket.ticketId,
      ...(ticket.fromName !== undefined ? { fromName: ticket.fromName } : {}),
      origin: ticket.origin,
      createdAt: ticket.createdAt,
      excerpt: glimpseOf(ticket).excerpt,
    }),
  });
}

/**
 * **The one entry point**: a new ticket was written, in this mutation. A safety ticket is mailed at
 * once while the hour's bound allows; any other — and a safety ticket past the bound, marked held —
 * opens the lane's window if none is open, or waits for the open one's close.
 */
export async function noteNewSupportTicket(
  ctx: MutationCtx,
  ticket: NewSupportTicket,
): Promise<void> {
  const now = Date.now();
  if (ticket.category === 'safety') {
    if (!(await safetyAtBound(ctx, ticket.ticketId, now))) {
      await mailSafetyTicket(ctx, ticket);
      return;
    }
    console.warn(SUPPORT_SAFETY_HELD_LOG);
    await ctx.db.patch(ticket.ticketId, { heldForLane: true });
  }
  const until = await busyUntil(ctx, SUPPORT_LANE_KEY);
  if (until !== null && now < until + SUPPORT_WINDOW_LATE_MS) return;
  if (until !== null) console.warn(SUPPORT_WINDOW_LOST_LOG);
  const end = now + SUPPORT_WINDOW_MS;
  await setBusyUntil(ctx, SUPPORT_LANE_KEY, end);
  await scheduleLaneEmail(
    ctx,
    laneEmail(
      {
        count: 1,
        more: false,
        topics: { [ticket.category]: 1 },
        tickets: [glimpseOf(ticket)],
      },
      true,
    ),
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
  const tickets: TicketGlimpse[] = [];
  let count = 0;
  let past = false;
  for (const row of rows) {
    // A safety ticket counts only when it was held for the lane; one mailed at once was told.
    const mailedAtOnce = row.category === 'safety' && row.heldForLane !== true;
    // A ticket an admin's Erase is running on is read as one already gone: never counted, and its
    // words never quoted to staff.
    if (row._id === announced || mailedAtOnce || isErasing(row) || isSeedProfile(row.clerkUserId)) {
      continue;
    }
    if (count === SUPPORT_WINDOW_COUNT_CAP) {
      past = true;
      break;
    }
    count += 1;
    topics[row.category] = (topics[row.category] ?? 0) + 1;
    // The window's first few, by filing time (the index's order): rows already read, no more reads.
    if (tickets.length < SUPPORT_EMAIL_TICKETS) {
      tickets.push(glimpseOf({ category: row.category, origin: originOf(row), body: row.body }));
    }
  }
  // Past the cap, or a read that filled before it reached the window's end, counted or not.
  const more = past || rows.length === WINDOW_READ_LIMIT;
  return { count, more, topics, tickets };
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
  // Quiet only when the read saw the whole window: a read that stopped short may have left real
  // tickets past it, so it sends and opens the next window whatever it counted.
  if (tally.count === 0 && !tally.more) {
    await clearBusyUntil(ctx, SUPPORT_LANE_KEY);
    return 'quiet';
  }
  const now = Date.now();
  const end = now + SUPPORT_WINDOW_MS;
  await setBusyUntil(ctx, SUPPORT_LANE_KEY, end);
  await scheduleLaneEmail(ctx, laneEmail(tally, false, args.from));
  await ctx.scheduler.runAfter(SUPPORT_WINDOW_MS, internal.operatorAlerts.closeSupportWindow, {
    until: end,
    from: now,
  });
  return 'sent';
}
