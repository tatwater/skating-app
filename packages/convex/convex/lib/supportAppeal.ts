/**
 * **The one definition of an appeal** (B06, D438): the Appeals lane lists by it and the July erase
 * holds by it, so the two can never disagree about which ticket is someone's appeal.
 *
 * A ticket is an appeal at `now` when either:
 * - it came through the app, its category is `account`, and its filer is suspended or banned; or
 * - it was emailed, its sender check passed, and its sender's address is on exactly one account
 *   (`accountForEmail`, regardless of case) that is suspended or banned.
 *
 * "Suspended or banned" is read as the sign-in gate reads it (core's `isLockedOut` minus the
 * deletion states, and `isSuspendedNow`): a suspension whose end has passed is over, swept or not;
 * an account being deleted, or gone, holds nothing. Nothing about the answer is stored, so it is
 * always current: a lifted ban stops holding its appeal at the next read.
 */

import { isSuspendedNow } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { accountForEmail } from './supportAccountMatch';
import { isErasing, type ProfileTake, ticketOrigin } from './supportLookups';

type Reader = Pick<QueryCtx, 'db'>;

/** The door an appeal came through: the app's form, or email from the account's address. */
export type AppealDoor = 'app' | 'email';

/** An appeal: whose it is (the account it is about) and how it arrived. */
export interface Appeal {
  userId: Id<'profiles'>;
  door: AppealDoor;
}

/**
 * How the rule reads an account: a filer by id, and an address's holders (`accountForEmail`'s take).
 * Plain reads by default; a caller with a budget passes its own, and its reads are counted there.
 */
export interface AppealReads {
  profile: (id: Id<'profiles'>) => Promise<Doc<'profiles'> | null>;
  byEmail?: ProfileTake;
}

/** Profiles the rule reads at most for one ticket: one filer, or an address's two holders. */
export const APPEAL_PROFILE_READS = 2;

/** Whether an account's standing holds an appeal at `now`: banned, or suspended right now. */
export function standingHoldsAppeal(
  profile: Pick<Doc<'profiles'>, 'status' | 'suspendedUntil'>,
  now: number,
): boolean {
  return profile.status === 'banned' || isSuspendedNow(profile, now);
}

/**
 * **Which tickets can be appeals at all**, from the ticket alone: an app ticket of category
 * `account` with a filer, or an emailed ticket with a sender whose check passed. A cheap filter
 * before any account is read; {@link appealOf} still decides.
 */
export function mayBeAppeal(
  ticket: Pick<
    Doc<'supportTickets'>,
    'origin' | 'category' | 'userId' | 'fromEmail' | 'emailAuth' | 'erasingAt'
  >,
): boolean {
  // One being erased (an admin's Erase, or the July clear part-way through it) is no appeal: it
  // leaves the lane with its Inbox item, and nothing holds it.
  if (isErasing(ticket)) return false;
  if (ticketOrigin(ticket) === 'email') {
    return ticket.emailAuth === 'pass' && ticket.fromEmail !== undefined;
  }
  return ticket.category === 'account' && ticket.userId !== undefined;
}

/**
 * **The ticket's appeal at `now`, or `null`** — the one rule (D438). Reads one profile for an app
 * ticket, at most {@link APPEAL_PROFILE_READS} for an emailed one, and none for a ticket that can't
 * be one ({@link mayBeAppeal}).
 */
export async function appealOf(
  ctx: Reader,
  ticket: Doc<'supportTickets'>,
  now: number,
  reads: AppealReads = { profile: (id) => ctx.db.get(id) },
): Promise<Appeal | null> {
  if (!mayBeAppeal(ticket)) return null;
  if (ticketOrigin(ticket) === 'email') {
    const account = await accountForEmail(ctx, ticket.fromEmail ?? '', reads.byEmail, now);
    return account === null || account.standing === 'active'
      ? null
      : { userId: account.profileId, door: 'email' };
  }
  const userId = ticket.userId;
  if (userId === undefined) return null;
  const profile = await reads.profile(userId);
  return profile !== null && standingHoldsAppeal(profile, now) ? { userId, door: 'app' } : null;
}

/** Whether the ticket is an appeal at `now` ({@link appealOf}). */
export async function isAppeal(
  ctx: Reader,
  ticket: Doc<'supportTickets'>,
  now: number,
  reads?: AppealReads,
): Promise<boolean> {
  return (await appealOf(ctx, ticket, now, reads)) !== null;
}

/**
 * **Whether the July clear keeps this ticket as an appeal at `now`** — the one question the clear's
 * hold asks (`supportClear`) and an admin's Erase asks before it takes a ticket the hold would keep
 * (`supportErase`): {@link isAppeal}, named once so the two can never ask different rules. The Erase
 * asks it of an open ticket too, so an appeal still being answered needs the same confirmation as one
 * the clear is holding.
 */
export function heldByTheClear(
  ctx: Reader,
  ticket: Doc<'supportTickets'>,
  now: number,
  reads?: AppealReads,
): Promise<boolean> {
  return isAppeal(ctx, ticket, now, reads);
}
