/**
 * **A profile's name, written as one** (D476). A living profile holds its name three ways: the given
 * name, the family name, and `displayName`, the two joined given first, which every reader shows (the
 * search index and the People rows included). The three are made together by core's `storedName` and
 * written together through {@link profileNameFields}, so they can't disagree; a deletion clears both
 * parts as it sets `DELETED_DISPLAY_NAME` ({@link deletedNameFields}), so no real name stays beside it.
 * The one profile writer that takes a person's name is the acceptance (`consent.acceptTerms`); no
 * path renames after it.
 */

import {
  DELETED_DISPLAY_NAME,
  NAME_REFUSAL_MESSAGES,
  type NameRefusalReason,
  type StoredName,
  splitDisplayName,
  storedName,
} from '@skating/core';
import { ConvexError } from 'convex/values';
import type { Doc } from '../_generated/dataModel';

type NameFields = Pick<Doc<'profiles'>, 'displayName' | 'givenName' | 'familyName'>;

/** The three fields a writer of a living profile's name patches, from a name core made. */
export function profileNameFields(name: StoredName): NameFields {
  return { displayName: name.displayName, givenName: name.givenName, familyName: name.familyName };
}

/** What a deletion writes of the name: "Deleted skater", and neither part (a patch removes them). */
export function deletedNameFields(): {
  displayName: string;
  givenName: undefined;
  familyName: undefined;
} {
  return { displayName: DELETED_DISPLAY_NAME, givenName: undefined, familyName: undefined };
}

/**
 * The name an acceptance's account carries. The two parts when either is sent (they win over a
 * `displayName` sent beside them); else, from an older client that sends one full name only, that
 * name cut at its last space, so a one-word name is refused for its missing family name exactly as a
 * two-field client's would be. Neither: the given name is missing.
 */
export function accountName(account: {
  givenName?: string | undefined;
  familyName?: string | undefined;
  displayName?: string | undefined;
}): ReturnType<typeof storedName> {
  if (account.givenName !== undefined || account.familyName !== undefined) {
    return storedName({
      givenName: account.givenName ?? '',
      familyName: account.familyName ?? '',
    });
  }
  return storedName(splitDisplayName(account.displayName ?? ''));
}

/**
 * The acceptance's refusal of a name: the `name_invalid` code every client already sends back to the
 * Account step, the closed reason beside it, and that reason's words, which an older client shows
 * because it prefers the server's message.
 */
export function refuseName(reason: NameRefusalReason): never {
  throw new ConvexError({ code: 'name_invalid', reason, message: NAME_REFUSAL_MESSAGES[reason] });
}

/**
 * The parts a profile from before the two fields gets (`profileNameBackfill`), or `null` when it
 * needs none: one that has a given name already, one being deleted or gone, and one with no name.
 * Its name is cut at the last space; a one-word name gets a given name and no family name. The
 * display name is never rewritten, and a stored legacy name is not held to the new rule.
 */
export function legacyNameParts(
  profile: Pick<Doc<'profiles'>, 'displayName' | 'givenName' | 'status'>,
): { givenName: string; familyName?: string } | null {
  if (profile.givenName !== undefined) return null;
  if (profile.status === 'deleted' || profile.displayName === DELETED_DISPLAY_NAME) return null;
  const { givenName, familyName } = splitDisplayName(profile.displayName);
  if (givenName === '') return null;
  return familyName === '' ? { givenName } : { givenName, familyName };
}
