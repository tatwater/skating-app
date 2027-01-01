/**
 * The People figures, read one way (B01 §5.7): the Overview's People card and the People lanes both
 * come through here, so a lane's count and the card's figure for it can't disagree.
 *
 * - **Stored lanes** (Everyone, Staff, Banned, Restricted, Leaving, Deleted) are `peopleCounts`, moved
 *   by the writer of `peopleRows` with the rows themselves — exact. Until the rows backfill has run
 *   they are floors and say so (`capped`).
 * - **Time-bound lanes** — Suspended (still running) and Newest (the last week) — are counted from the
 *   very index range the list pages through ({@link laneRange}), capped at {@link LANE_COUNT_CAP}.
 * - **Queue lanes** — Flagged and Appeals open — group the open queue each reads (open flags, waiting
 *   support tickets), so the lane's people and its count come from the same rows. Flagged means the
 *   person *or their content* (the founder, 2026-11-14), through each flag's stamped subject.
 */

import { COUNT_CAP, type Count, cappedCount, NEWEST_DAYS, type PeopleLane } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { flagSubject } from './flagSubject';
import { readOpenFlags } from './openFlags';
import {
  OPEN_ENDED,
  type PeopleBackfill,
  personRowOf,
  readPending,
  type StoredCountKey,
} from './peopleRows';
import { DOC_MAX, ReadBudget, ROW_MAX, requestBudget } from './readBudget';
import {
  APPEAL_PROFILE_READS,
  type Appeal,
  type AppealDoor,
  appealOf,
  mayBeAppeal,
} from './supportAppeal';
import {
  emailedPassedByStatus,
  type ProfileTake,
  ticketOrigin,
  ticketsFromEmail,
} from './supportLookups';

const DAY_MS = 86_400_000;

/** A time-bound or queue lane counts this far, then reads "200+". */
export const LANE_COUNT_CAP = COUNT_CAP;

// ── Stored counts ──────────────────────────────────────────────────────────────────────────────

export interface StoredCounts {
  /** A stored count — never `capped`: until the rows backfill is done it may be wrong (`pending`). */
  count: (key: StoredCountKey) => Count;
  /** Every profile has a row: the stored counts are exact. */
  rowsReady: boolean;
  /** Every flag carries its subject: a person's content flags are all found. */
  flagSubjectsReady: boolean;
  /** Every People backfill not yet finished (`PEOPLE_BACKFILLS`). */
  pending: PeopleBackfill[];
}

/** The stored counts and the backfills' state — two handfuls of tiny rows. */
export async function readStoredCounts(ctx: QueryCtx): Promise<StoredCounts> {
  const rows = await ctx.db.query('peopleCounts').take(64);
  const byKey = new Map(rows.map((r) => [r.key, r.count]));
  const { pending } = await readPending(ctx);
  return {
    count: (key) => ({ count: Math.max(0, byKey.get(key) ?? 0), capped: false }),
    rowsReady: !pending.includes('rows'),
    flagSubjectsReady: !pending.includes('flagSubjects'),
    pending,
  };
}

// ── Time-bound lanes: one range for the list and its count ─────────────────────────────────────

/**
 * The index range a time-bound lane reads, in the lane's order:
 * - **suspended** — still running at `now`, soonest to lapse first, an open-ended one last. A lapsed
 *   suspension leaves the range the moment it lapses, whatever the stored status says until the sweep
 *   resets it.
 * - **newest** — accounts made in the last {@link NEWEST_DAYS} days, newest first, tombstones left out.
 */
export function laneRange(ctx: QueryCtx, lane: 'suspended' | 'newest', now: number) {
  if (lane === 'suspended') {
    return ctx.db
      .query('peopleRows')
      .withIndex('by_suspended_until', (q) => q.gt('suspendedUntil', now))
      .order('asc');
  }
  return ctx.db
    .query('peopleRows')
    .withIndex('by_live_created', (q) =>
      q.eq('live', true).gte('createdAt', now - NEWEST_DAYS * DAY_MS),
    )
    .order('desc');
}

/** A time-bound lane's count, from its own range, and (for Suspended) when the soonest one lapses. */
export async function countTimeLane(
  ctx: QueryCtx,
  lane: 'suspended' | 'newest',
  now: number,
): Promise<{ count: Count; first: Doc<'peopleRows'> | null }> {
  const rows = await laneRange(ctx, lane, now).take(LANE_COUNT_CAP + 1);
  return { count: cappedCount(rows.length, LANE_COUNT_CAP), first: rows[0] ?? null };
}

/** When the soonest running suspension lapses, from Suspended's first row; `null` for none or open-ended. */
export function soonestLapse(first: Doc<'peopleRows'> | null): number | null {
  return first === null || first.suspendedUntil >= OPEN_ENDED ? null : first.suspendedUntil;
}

// ── Queue lanes ────────────────────────────────────────────────────────────────────────────────

/** One person with open flags on them or their content. */
export interface FlaggedPerson {
  userId: Id<'profiles'>;
  onUser: number;
  onContent: number;
  /** When their oldest open flag was filed — the lane's order, oldest first. */
  oldestAt: number;
}

/**
 * The people the open flags are about, oldest open flag first. The count is a floor (`capped`) when
 * the flags read stopped at its cap; `unknown` when a flag carries no subject yet — the flag-subject
 * backfill is pending, which a read says as `pending`, not as a cap.
 */
export function flaggedPeopleFrom(
  flags: readonly Doc<'contentFlags'>[],
  flagsCapped: boolean,
): { people: FlaggedPerson[]; count: Count; unknown: boolean } {
  const byPerson = new Map<string, FlaggedPerson>();
  let unknown = false;
  for (const flag of flags) {
    const subject = flagSubject(flag);
    if (subject === undefined) {
      unknown = true;
      continue;
    }
    if (subject === null) continue;
    const person = byPerson.get(subject) ?? {
      userId: subject,
      onUser: 0,
      onContent: 0,
      oldestAt: flag.createdAt,
    };
    if (flag.targetType === 'user') person.onUser++;
    else person.onContent++;
    person.oldestAt = Math.min(person.oldestAt, flag.createdAt);
    byPerson.set(subject, person);
  }
  const people = [...byPerson.values()].sort(
    (a, b) => a.oldestAt - b.oldestAt || (a.userId < b.userId ? -1 : 1),
  );
  return { people, count: { count: people.length, capped: flagsCapped }, unknown };
}

/**
 * The People rows of the people a queue lane names, in the queue's order, and whether any of them has
 * no row yet (it can't be listed). Light reads, at most one per person the queue names (≤ 200), all
 * at once (B01-4c): in the queue's order, in waves over the request's budget (`ReadBudget.waves`) —
 * one wave, at a light row's worth each. A person past the budget counts as not listable, as one with
 * no row does. The queue lanes' counts and lists — and the Overview's flagged figure — all count
 * through this, so a count is the people its list can show.
 */
export async function listablePeople(
  ctx: QueryCtx,
  ids: readonly Id<'profiles'>[],
): Promise<{ rows: Doc<'peopleRows'>[]; missing: boolean }> {
  const read = await requestBudget(ctx).waves<Id<'profiles'>, Doc<'peopleRows'> | null>(
    ids,
    () => ({ bytes: ROW_MAX.personRow, reads: 1 }),
    (id, share) => share.read('personRow', () => personRowOf(ctx, id)),
    () => null,
  );
  const rows = read.filter((row): row is Doc<'peopleRows'> => row !== null);
  return { rows, missing: rows.length < ids.length };
}

/** The open flag queue, read once for a page: the Overview's and the lanes' one read. */
export function readOpenFlagQueue(ctx: QueryCtx, viewerId: Id<'profiles'>) {
  return readOpenFlags(ctx, LANE_COUNT_CAP, viewerId);
}

/**
 * Candidate tickets read per waiting status and door for the Appeals open lane, at most (one past
 * it): a status's `account` tickets, and its emailed tickets whose sender check passed.
 */
export const APPEALS_CAP = 50;

/**
 * **What the Appeals lane's queue may spend**, in real bytes: what its two `account` reads were
 * charged at their worst before email joined the lane, so a request's other reads keep the room they
 * always had. Tickets and the accounts behind them are read as they weigh; a read whose worst case
 * would pass this is not made, and the queue says it is `capped`, a floor.
 */
export const APPEALS_BYTES = 2 * (APPEALS_CAP + 1) * ROW_MAX.supportTicket;

/** A waiting ticket that is an appeal, with whose it is and how it arrived. */
export interface WaitingAppeal {
  ticket: Doc<'supportTickets'>;
  appeal: Appeal;
}

/**
 * **The Appeals lane's membership** (D438): a waiting ticket is in the lane exactly when it is an
 * appeal by the one definition the July erase's hold also reads (`lib/supportAppeal.appealOf`). This
 * is the lane's one seam, and the person's record reads it too ({@link readPersonAppeals}): a lane
 * that listed every waiting `account` ticket, whatever its filer's standing, and emailed appeals
 * beside them would change only this function, and the record with it — the hold keeps the
 * definition either way.
 */
function laneAppealOf(
  ctx: QueryCtx,
  ticket: Doc<'supportTickets'>,
  now: number,
  reads: Parameters<typeof appealOf>[3],
): Promise<Appeal | null> {
  return appealOf(ctx, ticket, now, reads);
}

/**
 * **The appeals still waiting** — the Appeals open lane's queue, its count and its list alike, and the
 * Overview's *open appeals*. Each waiting status is read by each door through its own index range to
 * {@link APPEALS_CAP} and one past it (a status's `account` tickets first, as before email; then its
 * emailed tickets whose sender check passed), so the lane never reads the whole support queue; then
 * each candidate, oldest first, is asked the one definition of an appeal. Every read is charged to
 * `budget` as it weighs, within {@link APPEALS_BYTES} of what it held when this began: a read whose
 * worst case would pass that is not made, and the answer is `capped`, a floor, as a status read to its
 * cap is. The same reads in the same order, so every caller with the room gets the same answer.
 * PII (D37): callers check `inbox.support.read`.
 */
export async function readWaitingAppeals(
  ctx: QueryCtx,
  now: number,
  budget: ReadBudget,
): Promise<{ appeals: WaitingAppeal[]; capped: boolean }> {
  const floor = budget.bytes - APPEALS_BYTES;
  const room = (bytes: number) => budget.bytes - bytes >= floor;
  const candidates: Doc<'supportTickets'>[] = [];
  let capped = false;
  const keep = async (read: (n: number) => Promise<Doc<'supportTickets'>[]>) => {
    const n = APPEALS_CAP + 1;
    if (!room(n * ROW_MAX.supportTicket) || !budget.affordsRead('supportTicket', n)) {
      capped = true;
      return;
    }
    const page = await budget.takeWeighed('supportTicket', n, read);
    capped ||= page.length > APPEALS_CAP;
    candidates.push(...page.slice(0, APPEALS_CAP));
  };
  const statuses = ['open', 'in_progress'] as const;
  for (const status of statuses) {
    await keep((n) =>
      ctx.db
        .query('supportTickets')
        .withIndex('by_status_category', (q) => q.eq('status', status).eq('category', 'account'))
        .take(n),
    );
  }
  for (const status of statuses) await keep((n) => emailedPassedByStatus(ctx, status, n));
  // Oldest first, so a budget that runs short leaves out the newest.
  candidates.sort((a, b) => a.createdAt - b.createdAt || (a._id < b._id ? -1 : 1));
  const appeals: WaitingAppeal[] = [];
  for (const ticket of candidates) {
    if (!mayBeAppeal(ticket)) continue;
    // Its worst: an address's two holders (an app ticket's filer is one).
    if (
      !room(APPEAL_PROFILE_READS * DOC_MAX) ||
      !budget.affordsRead('profile', APPEAL_PROFILE_READS)
    ) {
      capped = true;
      break;
    }
    const appeal = await laneAppealOf(ctx, ticket, now, {
      profile: async (id) => (await budget.measured('profile', () => ctx.db.get(id))) ?? null,
      byEmail: (n, read) => budget.takeWeighed('profile', n, read),
    });
    if (appeal !== null) appeals.push({ ticket, appeal });
  }
  return { appeals, capped };
}

/** A person's support tickets read for their appeals, by each door, newest first, at most. */
export const PERSON_APPEAL_TICKETS = 50;

/** One appeal on a person's record: what they wrote, and the door it came through. */
export interface PersonAppeal {
  ticketId: Id<'supportTickets'>;
  status: Doc<'supportTickets'>['status'];
  createdAt: number;
  /** What they wrote — support's to read (PII, D37), and only ever sent to a viewer who may. */
  body: string;
  door: AppealDoor;
}

/**
 * **A person's appeals still waiting**, for their record, oldest first — by the lane's own rule
 * ({@link laneAppealOf}), so the record and the Appeals lane never disagree about which ticket is
 * someone's appeal. Two reads, each to {@link PERSON_APPEAL_TICKETS} and one past it, newest first:
 * the app tickets they filed (`by_clerk_user_created`), and the emailed tickets from their account's
 * address (`ticketsFromEmail` on `emailKey`; none without one). Each is weighed as it is read and
 * sized by what the budget has left, and the address's holders are read once (an emailed ticket's
 * rule asks who holds its address, and every one here shares it), so a person past the budget gets a
 * `capped` answer, a floor, rather than a throw. An address on two accounts names nobody, as in the
 * lane. PII (D37): callers check `inbox.support.read`.
 */
export async function readPersonAppeals(
  ctx: QueryCtx,
  target: Doc<'profiles'>,
  now: number,
  budget: ReadBudget,
): Promise<{ appeals: PersonAppeal[]; capped: boolean }> {
  const n = PERSON_APPEAL_TICKETS + 1;
  const tickets: Doc<'supportTickets'>[] = [];
  let capped = false;
  const keep = async (read: (n: number) => Promise<Doc<'supportTickets'>[]>) => {
    const size = budget.affordsRead('supportTicket') ? budget.rows('supportTicket', n) : 0;
    if (size === 0) {
      capped = true;
      return;
    }
    const rows = await budget.takeWeighed('supportTicket', size, read);
    capped ||= rows.length >= size;
    tickets.push(...rows.slice(0, PERSON_APPEAL_TICKETS));
  };
  // A concrete Clerk subject finds app tickets only: an emailed ticket names nobody (B06, D430).
  await keep((size) =>
    ctx.db
      .query('supportTickets')
      .withIndex('by_clerk_user_created', (q) => q.eq('clerkUserId', target.clerkUserId))
      .order('desc')
      .take(size),
  );
  const address = target.emailKey;
  if (address !== undefined) {
    await keep((size) => ticketsFromEmail(ctx, address, { limit: size, order: 'desc' }));
  }
  // The address's holders, read once and charged as they weigh: every emailed ticket here is from it.
  let holders: Promise<Doc<'profiles'>[]> | null = null;
  const byEmail: ProfileTake = (size, read) => {
    holders ??= budget.takeWeighed('profile', size, read);
    return holders;
  };
  const appeals: PersonAppeal[] = [];
  for (const ticket of tickets) {
    if (ticket.status === 'resolved' || !mayBeAppeal(ticket)) continue;
    const emailed = ticketOrigin(ticket) === 'email';
    if (emailed && holders === null && !budget.affordsRead('profile', APPEAL_PROFILE_READS)) {
      capped = true;
      continue;
    }
    const appeal = await laneAppealOf(ctx, ticket, now, {
      // An app ticket's filer is the person whose record this is; any other is not their appeal.
      profile: async (id) => (id === target._id ? target : null),
      byEmail,
    });
    // An emailed ticket here is from their own address, so the rule's one holder is them; an app
    // ticket names them as its filer (above). Either way an appeal found is theirs.
    if (appeal === null) continue;
    appeals.push({
      ticketId: ticket._id,
      status: ticket.status,
      createdAt: ticket.createdAt,
      body: ticket.body,
      door: appeal.door,
    });
  }
  appeals.sort((a, b) => a.createdAt - b.createdAt || (a.ticketId < b.ticketId ? -1 : 1));
  return { appeals, capped };
}

/**
 * The Overview's queue read: its own allowance of {@link APPEALS_BYTES}, apart from the request's
 * helpers' budget its lanes count with, as the queue was read before it was charged at all.
 */
export function appealsBudget(): ReadBudget {
  return new ReadBudget(APPEALS_BYTES);
}

/** One person with an appeal open: the appeals still waiting about them, and how many came by email. */
export interface AppealingPerson {
  userId: Id<'profiles'>;
  appeals: number;
  /** Of {@link AppealingPerson.appeals}, those emailed from the account's address. */
  byEmail: number;
  oldestAt: number;
}

/**
 * The people with appeals waiting, oldest first — the Appeals open lane and the Overview's *open
 * appeals*, which count people, not tickets ({@link laneCounter}), and can only list a person with a
 * row. A floor whenever a read stopped short (`capped`).
 */
export function appealsFrom(
  waiting: readonly WaitingAppeal[],
  capped: boolean,
): { people: AppealingPerson[]; capped: boolean } {
  const byPerson = new Map<string, AppealingPerson>();
  for (const { ticket, appeal } of waiting) {
    const person = byPerson.get(appeal.userId) ?? {
      userId: appeal.userId,
      appeals: 0,
      byEmail: 0,
      oldestAt: ticket.createdAt,
    };
    person.appeals++;
    if (appeal.door === 'email') person.byEmail++;
    person.oldestAt = Math.min(person.oldestAt, ticket.createdAt);
    byPerson.set(appeal.userId, person);
  }
  const people = [...byPerson.values()].sort(
    (a, b) => a.oldestAt - b.oldestAt || (a.userId < b.userId ? -1 : 1),
  );
  return { people, capped };
}

// ── Every lane's count, one rule for the lanes and the Overview ──────────────────────────────

/** A lane's count: the number, whether its own read stopped at its cap, whether a row was missing. */
export interface LaneCount {
  count: number;
  over: boolean;
  missing: boolean;
  /** A time lane's first row (Suspended's soonest to lapse). */
  first?: Doc<'peopleRows'> | null;
}

/**
 * Each lane's count as its own list is read (D257): the stored lanes from `peopleCounts`, the time
 * lanes from their index range to {@link LANE_COUNT_CAP} (charged ahead), the queue lanes as the people
 * their list can show (those with a row). `people.lanes` and the Overview's People card both count
 * through this, so the two can't give two numbers for one lane. `appealing` is `null` for a viewer
 * who may not read support (PII, D37).
 */
export function laneCounter(
  ctx: QueryCtx,
  now: number,
  stored: StoredCounts,
  flagged: readonly { userId: Id<'profiles'> }[],
  appealing: readonly { userId: Id<'profiles'> }[] | null,
): (lane: PeopleLane) => Promise<LaneCount> {
  const budget = requestBudget(ctx);
  const of = (count: number): LaneCount => ({ count, over: false, missing: false });
  const time = async (lane: 'suspended' | 'newest') => {
    // The lane's own range, read to its cap and one past it: charged ahead, as the queues' are.
    budget.reserve('personRow', LANE_COUNT_CAP + 1);
    const { count, first } = await countTimeLane(ctx, lane, now);
    return { count: count.count, over: count.capped, missing: false, first };
  };
  const listable = async (people: readonly { userId: Id<'profiles'> }[]) => {
    const { rows, missing } = await listablePeople(
      ctx,
      people.map((p) => p.userId),
    );
    return { count: rows.length, over: false, missing };
  };
  return async (lane) => {
    switch (lane) {
      case 'staff':
        return of(stored.count('admins').count + stored.count('moderators').count);
      case 'suspended':
      case 'newest':
        return time(lane);
      case 'flagged':
        return listable(flagged);
      case 'appeals':
        return listable(appealing ?? []);
      default:
        return of(stored.count(lane).count);
    }
  };
}

// ── The Overview's People card ─────────────────────────────────────────────────────────────────

/**
 * The Overview's People column, through the lanes' own counter ({@link laneCounter}) — every figure is
 * the number its People lane shows: *N users* is Everyone (live, from the rows), staff and the
 * stored lanes their stored counts, Suspended and Newest their ranges, Flagged and *open appeals* the
 * people their lists can show (appeals as people, not tickets). `flags` is the open queue the Overview
 * already read for its Inbox card; appeals are read here, and only for a viewer who may read support
 * (PII, D37) — `null` otherwise.
 */
export async function peopleCardFigures(
  ctx: QueryCtx,
  now: number,
  flags: { flags: Doc<'contentFlags'>[]; capped: boolean },
  readsSupport: boolean,
) {
  const stored = await readStoredCounts(ctx);
  const flagged = flaggedPeopleFrom(flags.flags, flags.capped);
  const waiting = readsSupport ? await readWaitingAppeals(ctx, now, appealsBudget()) : null;
  const appealing = waiting === null ? null : appealsFrom(waiting.appeals, waiting.capped);
  const counts = laneCounter(ctx, now, stored, flagged.people, appealing?.people ?? null);
  const stamp = (lane: LaneCount, capped = false): Count => ({
    count: lane.count,
    capped: capped || lane.over || lane.missing,
  });
  const suspended = await counts('suspended');
  return {
    moderators: stored.count('moderators'),
    admins: stored.count('admins'),
    newThisWeek: stamp(await counts('newest')),
    suspended: stamp(suspended),
    nextSuspensionEnds: soonestLapse(suspended.first ?? null),
    banned: stored.count('banned'),
    flaggedPeople: stamp(await counts('flagged'), flagged.count.capped),
    appealsOpen: appealing === null ? null : stamp(await counts('appeals'), waiting?.capped),
    leaving: stored.count('leaving'),
    totalUsers: stamp(await counts('everyone')) as Count | null,
    /**
     * Backfills not yet finished that the card rests on — every figure may be wrong until they are,
     * which `capped` doesn't say (it's only a read that stopped at its cap).
     */
    pending: [
      ...stored.pending.filter((b) => b === 'rows'),
      ...(!stored.flagSubjectsReady || flagged.unknown ? (['flagSubjects'] as const) : []),
    ] as PeopleBackfill[],
  };
}
