/**
 * **`profiles.signInMethods`, and its one writer** (D648): which ways in an account has, mirrored from
 * Clerk for the console. Two callers: the webhook (`profiles.applyClerkMirrors`) the moment an account
 * changes, and the daily read of every account (`clerkSignInMethods`), which fills what the webhook
 * missed or didn't carry.
 */

import {
  isLeaving,
  mergeSignInMethods,
  type SignInMethods,
  type SignInMethodsRead,
  sameSignInMethods,
} from '@skating/core';
import { v } from 'convex/values';
import type { Doc } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';

export const signInMethodsValidator = v.object({
  google: v.boolean(),
  apple: v.boolean(),
  passkeys: v.number(),
  phone: v.boolean(),
});

/** What one Clerk record said, as a function's argument: a part it didn't say is absent. */
export const signInMethodsReadValidator = signInMethodsValidator.partial();

/**
 * Keep what Clerk said of this person, written only when it, or how new it is, moved. Answers what the
 * profile now holds (`null`: nothing whole yet) and whether the ways in themselves changed.
 *
 * - **Nothing for an account that is leaving or gone**: the deletion request cleared it, and a webhook
 *   landing later must not put it back.
 * - **Older news is refused**, by a stamp of its own (`signInMethodsAt`, when Clerk last changed the
 *   account whose record this came from), moved by a read that found nothing new too. Not the other
 *   mirrors' `clerkUpdatedAt`: the daily read doesn't carry theirs, so moving it would refuse an address
 *   still on its way, and leaving it would let a late webhook undo the read. It also stands still for
 *   somebody suspended or banned.
 * - **A suspended or banned person's is kept current**, unlike their address: nothing is sent by it.
 */
export async function writeSignInMethods(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  read: SignInMethodsRead,
  updatedAt: number | undefined,
): Promise<{ methods: SignInMethods | null; changed: boolean }> {
  if (profile.status === 'deleted' || isLeaving(profile)) return { methods: null, changed: false };
  const { signInMethods: kept, signInMethodsAt: keptAt } = profile;
  if (updatedAt !== undefined && keptAt !== undefined && updatedAt < keptAt) {
    return { methods: kept ?? null, changed: false };
  }
  const methods = mergeSignInMethods(kept, read);
  if (methods === null) return { methods, changed: false };
  const changed = !sameSignInMethods(kept, methods);
  const at = updatedAt ?? keptAt;
  if (changed || at !== keptAt) {
    await ctx.db.patch(profile._id, {
      signInMethods: methods,
      ...(at !== undefined && { signInMethodsAt: at }),
    });
  }
  return { methods, changed };
}
