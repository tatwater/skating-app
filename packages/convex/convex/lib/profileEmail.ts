/**
 * **A profile's mirrored address and its key, written as one** (B06, D430). `profiles.emailKey` is
 * the address in core's `emailKeyOf` form — trimmed, lowercased — so an emailed ticket's sender can
 * be matched to an account regardless of case (`lib/supportAccountMatch`). Every writer of
 * `profiles.email` writes {@link profileEmailFields}' pair in the same patch, so the two can never
 * disagree; a scrub clears both. `packages/guards/src/profileEmailWriters.test.ts` holds the list.
 *
 * **The key is stored only for a plausible address.** Empty, whitespace, over the address cap, or
 * anything core's `parseEmailAddress` would not read as one bare address: no key, the field absent,
 * never the empty string. A sender's address is always a parsed one, so an implausible mirror could
 * never match anyway — and absent is the safe direction for a hint.
 */

import { emailKeyOf, parseEmailAddress } from '@skating/core';

/** The key a profile holding `email` stores, or `undefined` (none: absent, empty or implausible). */
export function profileEmailKeyOf(email: string | undefined): string | undefined {
  if (typeof email !== 'string') return undefined;
  const key = emailKeyOf(email);
  if (key === '') return undefined;
  // A bare address parses to itself in key form; a display-name form, a list or junk does not.
  return parseEmailAddress(key)?.email === key ? key : undefined;
}

/**
 * The two fields a writer of `profiles.email` patches together: the address as given (unchanged
 * from what the mirror stored before the key existed) and its key. `undefined` for both clears both —
 * a patch removes a field set to `undefined`.
 */
export function profileEmailFields(email: string | undefined): {
  email: string | undefined;
  emailKey: string | undefined;
} {
  return { email, emailKey: profileEmailKeyOf(email) };
}

/**
 * **What a deletion request writes of the address** (B06, D430), in the request's one patch: the
 * mirror and its key scrubbed, and the key kept as `deletionEmailKey` — read by the account erase
 * alone, so an address the person moved to after their newest consent record still has its emailed
 * tickets erased. `undefined` (absent) when the mirror held no plausible address.
 */
export function deletionRequestEmailFields(email: string | undefined): {
  email: undefined;
  emailKey: undefined;
  deletionEmailKey: string | undefined;
} {
  return { email: undefined, emailKey: undefined, deletionEmailKey: profileEmailKeyOf(email) };
}
