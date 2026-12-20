/**
 * **A person's name, changed by staff on the person's request** (D476). Never self-serve: Settings
 * shows the name and where to ask, and a person writes to support (a marriage, a transition, a
 * mistake at onboarding). A staffer who holds `people.name` (a moderator or an admin) then runs this
 * one-off with the deployment's `run-function`, naming themselves as `staff` (the runbook's
 * *Changing a person's name*).
 *
 * - **The same rule as onboarding:** both parts through core's `storedName`, written through
 *   `lib/profileName.profileNameFields`, so the three stored fields agree and the refusal is the
 *   acceptance's (`name_invalid` with its reason and the two fields' words).
 * - **Every copy in step, in this transaction:** the profile's three fields; its People row
 *   (`refreshPersonRow`: the shown name, its sort key and its search text); the profile search
 *   index follows the row by itself. Everything else reads `displayName` when it shows it (cards,
 *   panels, group shares at their claim, staff signatures, emails at their send). What keeps the old
 *   name on purpose: the consent records, which hold the name as it was attested (D297), and an
 *   export bundle already built.
 * - **Refused:** an account being deleted, deleted, or emptied by a canceled deletion (its name is
 *   asked again at onboarding); a staffer without the capability, not active or leaving; a staffer
 *   changing their own name (another staffer does it).
 * - **Audited without the name:** one `change_name` row on the person, by the staffer, with a fixed
 *   reason. Neither name goes in it: the request is in the support thread, and a row that kept the
 *   old name would keep it forever.
 */

import {
  canActNow,
  DELETED_DISPLAY_NAME,
  isLeaving,
  normalizeUsername,
  storedName,
} from '@skating/core';
import { ConvexError, v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import { internalMutation, type MutationCtx } from './_generated/server';
import { typed, writePersonAudit } from './lib/audit';
import { hasCapability } from './lib/auth';
import { refreshPersonRow } from './lib/peopleRows';
import { profileNameFields, refuseName } from './lib/profileName';

/** The audit row's reason: fixed words, never the request's own. */
export const CHANGE_NAME_REASON = 'Changed on the person’s request to support';

/** The refusals, by what they refuse. */
export const CHANGE_NAME_REFUSALS = {
  noPerson: 'No account has that username.',
  notLiving: 'That account is being deleted or is gone, so its name isn’t changed.',
  noStaff: 'No staff account has that username.',
  staffCannot: 'That staffer can’t change names right now.',
  ownName: 'A staffer’s own name is changed by another staffer.',
} as const;

async function byUsername(ctx: MutationCtx, username: string): Promise<Doc<'profiles'> | null> {
  return ctx.db
    .query('profiles')
    .withIndex('by_username', (q) => q.eq('username', normalizeUsername(username)))
    .unique();
}

/** Whether a profile's name is a living person's: not being deleted, gone, or emptied. */
function isLivingName(profile: Doc<'profiles'>): boolean {
  return (
    profile.status !== 'deleted' &&
    profile.status !== 'deleting' &&
    !isLeaving(profile) &&
    profile.displayName !== DELETED_DISPLAY_NAME
  );
}

export const changeName = internalMutation({
  args: {
    /** The person's username, as the console shows it (with or without the `@`). */
    username: v.string(),
    givenName: v.string(),
    familyName: v.string(),
    /** The staffer making the change, by username: the audit row's actor. */
    staff: v.string(),
  },
  handler: async (ctx, args): Promise<{ changed: boolean }> => {
    const now = Date.now();
    const staff = await byUsername(ctx, args.staff.replace(/^@/, ''));
    if (staff === null) throw new ConvexError(CHANGE_NAME_REFUSALS.noStaff);
    if (!hasCapability(staff, 'people.name') || !canActNow(staff, now) || isLeaving(staff)) {
      throw new ConvexError(CHANGE_NAME_REFUSALS.staffCannot);
    }
    const person = await byUsername(ctx, args.username.replace(/^@/, ''));
    if (person === null) throw new ConvexError(CHANGE_NAME_REFUSALS.noPerson);
    if (person._id === staff._id) throw new ConvexError(CHANGE_NAME_REFUSALS.ownName);
    if (!isLivingName(person)) throw new ConvexError(CHANGE_NAME_REFUSALS.notLiving);

    const made = storedName({ givenName: args.givenName, familyName: args.familyName });
    if (!made.ok) refuseName(made.reason);
    const fields = profileNameFields(made.name);
    if (
      person.displayName === fields.displayName &&
      person.givenName === fields.givenName &&
      person.familyName === fields.familyName
    ) {
      return { changed: false };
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
    return { changed: true };
  },
});
