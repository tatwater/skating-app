/**
 * **A person's name, changed on the person's request** (D476). Never self-serve: Settings shows the
 * name and where to ask, and a person writes to support (a marriage, a transition, a mistake at
 * onboarding). **An operator one-off:** whoever holds the deployment runs `changeName` with
 * `run-function` (the founder, today) and names the staffer who took the request as `staff` (the
 * runbook's *Changing a person's name*). A moderator can't run it: that waits on a console action
 * (B07 §8.2, owed).
 *
 * - **The same rule as onboarding:** both parts through core's `storedName`, written through
 *   `lib/profileName.profileNameFields`, so the three stored fields agree and the refusal is the
 *   acceptance's (`name_invalid` with its reason and the two fields' words).
 * - **Every copy in step:** the profile's three fields and its People row (`refreshPersonRow`: the
 *   shown name, its sort key and its search text) in one transaction, `applyNameChange`; the profile
 *   search index follows the row by itself. Then, once that has committed, Clerk's first and last
 *   name (`PATCH /users/{id}`), so a deletion canceled later doesn't prefill the old name at
 *   onboarding. Everything else reads `displayName` when it shows it. Kept on purpose: the consent
 *   records, which hold the name as it was attested (D297), and an export bundle already built.
 * - **Refused:** an account being deleted, deleted, or emptied by a canceled deletion (its name is
 *   asked again at onboarding). The named staffer must exist, be active and not leaving, and hold
 *   `people.name`: a guard against a mistyped or wrong username, not an authorization, since only
 *   someone holding the deployment can run this at all. A staffer's own name may be changed.
 * - **Audited without the name:** one `change_name` row on the person, by the named staffer, with
 *   fixed words. Neither name goes in it: the request is in the support thread, and a row that kept
 *   the old name would keep it forever.
 * - **Clerk's answer is in the result**, never a name: `updated`, `skipped` (a fake person from the
 *   dev seed, or no Clerk key), or `failed` with the status, so the operator knows to set the name
 *   in Clerk's dashboard (or runs this again: the profile writes nothing a second time, and Clerk
 *   is asked again).
 */

import { canActNow, hasLivingName, isLeaving, normalizeUsername, storedName } from '@skating/core';
import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { internalAction, internalMutation, type MutationCtx } from './_generated/server';
import { clerkRequest } from './clerkAdmin';
import { typed, writePersonAudit } from './lib/audit';
import { hasCapability } from './lib/auth';
import { refreshPersonRow } from './lib/peopleRows';
import { profileNameFields, refuseName } from './lib/profileName';
import { isSeedProfile } from './lib/seedPeople';

/** The audit row's reason: fixed words, never the request's own. */
export const CHANGE_NAME_REASON = 'Changed on the person’s request to support';

/** The refusals, by what they refuse. */
export const CHANGE_NAME_REFUSALS = {
  noPerson: 'No account has that username.',
  notLiving: 'That account is being deleted or is gone, so its name isn’t changed.',
  noStaff: 'No staff account has that username.',
  staffCannot: 'That staffer can’t change names right now.',
} as const;

const nameChangeArgs = {
  /** The person's username, as the console shows it (with or without the `@`). */
  username: v.string(),
  givenName: v.string(),
  familyName: v.string(),
  /** The staffer who took the request, by username: the audit row's actor. */
  staff: v.string(),
};

async function byUsername(ctx: MutationCtx, username: string): Promise<Doc<'profiles'> | null> {
  return ctx.db
    .query('profiles')
    .withIndex('by_username', (q) =>
      q.eq('username', normalizeUsername(username.replace(/^@/, ''))),
    )
    .unique();
}

/** The profile's half, in one transaction: checked, written, its People row moved, audited. */
export const applyNameChange = internalMutation({
  args: nameChangeArgs,
  handler: async (
    ctx,
    args,
  ): Promise<{
    changed: boolean;
    clerkUserId: string;
    clerk: { first_name: string; last_name: string };
  }> => {
    const now = Date.now();
    const staff = await byUsername(ctx, args.staff);
    if (staff === null) throw new ConvexError(CHANGE_NAME_REFUSALS.noStaff);
    if (!hasCapability(staff, 'people.name') || !canActNow(staff, now) || isLeaving(staff)) {
      throw new ConvexError(CHANGE_NAME_REFUSALS.staffCannot);
    }
    const person = await byUsername(ctx, args.username);
    if (person === null) throw new ConvexError(CHANGE_NAME_REFUSALS.noPerson);
    if (!hasLivingName(person)) throw new ConvexError(CHANGE_NAME_REFUSALS.notLiving);

    const made = storedName({ givenName: args.givenName, familyName: args.familyName });
    if (!made.ok) refuseName(made.reason);
    const fields = profileNameFields(made.name);
    const clerk = { first_name: made.name.givenName, last_name: made.name.familyName };
    if (
      person.displayName === fields.displayName &&
      person.givenName === fields.givenName &&
      person.familyName === fields.familyName
    ) {
      return { changed: false, clerkUserId: person.clerkUserId, clerk };
    }

    await ctx.db.patch(person._id, fields);
    await refreshPersonRow(ctx, person._id, { now });
    await writePersonAudit(ctx, {
      actorId: staff._id,
      action: 'change_name',
      targetType: 'user',
      targetId: person._id,
      reason: typed(CHANGE_NAME_REASON),
      createdAt: now,
    });
    return { changed: true, clerkUserId: person.clerkUserId, clerk };
  },
});

/** What Clerk did with the name: set, not asked (and why), or refused with its status. */
export type ClerkNameOutcome =
  | { clerk: 'updated' }
  | { clerk: 'skipped'; why: 'seed' | 'no_key' }
  | { clerk: 'failed'; status: string };

/**
 * **The one-off** (`run-function --function profileNameChange:changeName`): the profile's half, then
 * Clerk's. A refusal throws before anything is written; Clerk's failure doesn't undo the profile.
 */
export const changeName = internalAction({
  args: nameChangeArgs,
  handler: async (ctx, args): Promise<{ changed: boolean } & ClerkNameOutcome> => {
    const done = await ctx.runMutation(internal.profileNameChange.applyNameChange, args);
    const { changed, clerkUserId } = done;
    if (isSeedProfile(clerkUserId)) return { changed, clerk: 'skipped', why: 'seed' };
    const key = process.env.CLERK_SECRET_KEY;
    if (!key) return { changed, clerk: 'skipped', why: 'no_key' };
    const answer = await clerkRequest(
      key,
      `/users/${clerkUserId}`,
      'PATCH',
      () => false,
      done.clerk,
    );
    if (answer.ok) return { changed, clerk: 'updated' };
    // The status only: never the name, and not the Clerk id either (the operator has the username).
    console.error(`profileNameChange: Clerk refused the name (${answer.failure})`);
    return { changed, clerk: 'failed', status: answer.failure };
  },
});
