/**
 * **An emailed ticket's sender, matched to an account — a hint, never an identity** (B06, D430,
 * D432). Two things live here:
 *
 * - {@link accountForEmail}: the one account whose mirrored address is the sender's, regardless of
 *   case, or `null`. Pure of side effects. The console draws the ticket head's hint from it at view
 *   time (and the Appeals lane's one definition of an appeal will read it), so nothing about a match
 *   is ever stored: not on the ticket, not anywhere.
 * - {@link notifyEmailArrived}: the one thing a match triggers — an in-app notice to that account
 *   that its email arrived, and only with a passed sender check.
 *
 * **What a match never does.** It never sets `userId` or `clerkUserId` on a ticket, never changes
 * where a reply goes, never authorizes anything. An address on two accounts is no match — ambiguity
 * is the safe direction. (Clerk holds one address to one user, compared without case, so two live
 * accounts share a key only through a stale mirror: an address one account gave up and another took,
 * before the first's mirror caught up.)
 */

import { type EmailAuthResult, emailKeyOf, isSuspendedNow } from '@skating/core';
import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';
import { isSeedProfile } from './seedPeople';
import { type ProfileTake, profilesByEmailKey } from './supportLookups';

type Reader = Pick<QueryCtx, 'db'>;

/** What the console's hint needs of a matched account: its handle, its record, its standing. */
export interface EmailAccount {
  /** The People record to link. */
  profileId: Id<'profiles'>;
  /** The handle, without the `@` ("This address is on @sam’s account"). */
  username: string;
  /**
   * `suspended` and `banned` are said in the hint; `active` says nothing. Read as the sign-in gate
   * reads it (`isSuspendedNow`): a suspension whose end has passed is over, swept or not.
   */
  standing: 'active' | 'suspended' | 'banned';
}

/**
 * Profiles the match reads at most: two, so an address on a second account is seen and is no match.
 * A caller charging the read to a budget (the Inbox item's hint) sizes it by this.
 */
export const ACCOUNT_MATCH_READ = 2;

/** A profile that is leaving or gone: never matched, whatever its row still holds. */
function isLeaving(profile: Doc<'profiles'>): boolean {
  return (
    profile.status === 'deleting' ||
    profile.status === 'deleted' ||
    profile.deletionRequestedAt !== undefined
  );
}

/**
 * The profile that alone holds `address`'s key, or `null`: an empty address, no holder, two holders,
 * or a holder that is leaving or gone. Two reads at most (`profilesByEmailKey`, `eq` on the key).
 */
async function soleHolder(
  ctx: Reader,
  address: string,
  take?: ProfileTake,
): Promise<Doc<'profiles'> | null> {
  const key = emailKeyOf(address);
  if (key === '') return null;
  const holders = await profilesByEmailKey(ctx, key, ACCOUNT_MATCH_READ, take);
  if (holders.length !== 1) return null;
  const [profile] = holders;
  if (profile === undefined || profile.emailKey !== key || isLeaving(profile)) return null;
  return profile;
}

/**
 * **The account an address is on**, regardless of case and surrounding space, or `null` — exactly
 * one live account holding it, never a deleted or deletion-pending one, never for an empty address.
 * A hint for staff and nothing more (D430). Its one read, {@link ACCOUNT_MATCH_READ} profiles at
 * most, is made through `take` when one is given (the Inbox item charges it to its budget); its
 * standing is read at `now` (the caller's clock, as the rest of its view).
 */
export async function accountForEmail(
  ctx: Reader,
  address: string,
  take?: ProfileTake,
  now: number = Date.now(),
): Promise<EmailAccount | null> {
  const profile = await soleHolder(ctx, address, take);
  if (profile === null) return null;
  return {
    profileId: profile._id,
    username: profile.username,
    standing:
      profile.status === 'banned'
        ? 'banned'
        : isSuspendedNow(profile, now)
          ? 'suspended'
          : 'active',
  };
}

/**
 * **Tell the account an email arrived** (D432), from the mutation that files a new emailed ticket.
 * One in-app notice of `support_email_received` when, and only when, the sender check passed, the
 * address is on exactly one account, and that account has the type's toggle on (absent reads as off
 * until the rollout's backfill has written it, as every pref's gate does). A suspended account gets
 * it — they can sign in; a banned one is not special-cased. A fake seeded person never does (D287).
 *
 * The notice holds nothing of the email — not its words, its subject, its sender, the check's result
 * or the ticket — so it reveals nothing, is never pushed or emailed (core's `NOTIFICATION_PUSHES`),
 * and outlives the ticket's erasure harmlessly. It is written once: the ticket is filed once, in this
 * same transaction (an OCC retry runs both again or neither). Returns whether it was written.
 */
export async function notifyEmailArrived(
  ctx: MutationCtx,
  { fromEmail, emailAuth }: { fromEmail: string; emailAuth: EmailAuthResult },
): Promise<boolean> {
  if (emailAuth !== 'pass') return false;
  const profile = await soleHolder(ctx, fromEmail);
  if (profile === null || isSeedProfile(profile)) return false;
  if (profile.notificationPrefs.supportEmailReceived !== true) return false;
  await ctx.db.insert('notifications', {
    userId: profile._id,
    type: 'support_email_received',
    payload: { kind: 'email_arrived' },
    createdAt: Date.now(),
  });
  return true;
}
