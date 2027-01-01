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
 * Keep what Clerk said of this person, written only when it moved. Answers what the profile now holds
 * (`null`: nothing whole yet) and whether it wrote.
 *
 * - **Nothing for an account that is leaving or gone**: the deletion request cleared it, and a webhook
 *   landing later must not put it back.
 * - **Older news is refused**, by the stamp the other mirrors keep (`clerkUpdatedAt`): a webhook retried
 *   after a later one. The stamp itself is theirs to write, never moved here: a write of this alone
 *   would make them refuse an address still on its way.
 * - **A suspended or banned person's is kept current**, unlike their address: nothing is sent by it. The
 *   mirrors don't move their stamp, though, so two of their events landing out of order can leave the
 *   older one standing until the next daily read.
 */
export async function writeSignInMethods(
  ctx: MutationCtx,
  profile: Doc<'profiles'>,
  read: SignInMethodsRead,
  updatedAt: number | undefined,
): Promise<{ methods: SignInMethods | null; wrote: boolean }> {
  if (profile.status === 'deleted' || isLeaving(profile)) return { methods: null, wrote: false };
  const kept = profile.signInMethods;
  const stale =
    updatedAt !== undefined &&
    profile.clerkUpdatedAt !== undefined &&
    updatedAt < profile.clerkUpdatedAt;
  const methods = stale ? (kept ?? null) : mergeSignInMethods(kept, read);
  if (methods === null || sameSignInMethods(kept, methods)) return { methods, wrote: false };
  await ctx.db.patch(profile._id, { signInMethods: methods });
  return { methods, wrote: true };
}
