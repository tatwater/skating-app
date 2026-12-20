/**
 * **A profile's name, written as one** (D476). A living profile holds its name three ways: the given
 * name, the family name, and `displayName`, the two joined given first, which every reader shows (the
 * search index and the People rows included). The three are made together by core's `storedName` and
 * written together through {@link profileNameFields}, so they can't disagree; a deletion clears both
 * parts as it sets `DELETED_DISPLAY_NAME` ({@link deletedNameFields}), so no real name stays beside it.
 * Three writers give a living profile a name: the acceptance (`consent.acceptTerms`), a staff change
 * on the person's request (`profileNameChange.applyNameChange`), and the dev seed's fake people
 * (`inboxSeed.ensurePeople`); a person never renames themself. The rest only clear a name (a
 * deletion) or fill the parts from a legacy one (`profileNameBackfill`). The schema can't hold any
 * of this (both parts stay optional for good: a tombstone has neither, a one-word legacy name only a
 * given name), so the writers do, and the guard `packages/guards/src/profileNameWriters.test.ts`
 * fails on a write of the three by any function it doesn't list.
 */

import {
  DELETED_DISPLAY_NAME,
  NAME_REFUSAL_MESSAGES,
  type NameRefusalReason,
  ONE_FIELD_NAME_REFUSAL_MESSAGES,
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

type AccountNameArgs = {
  givenName?: string | undefined;
  familyName?: string | undefined;
  displayName?: string | undefined;
};

/** Whether the account came from an older client's one full-name field: no part sent at all. */
export function sentAsOneField(account: AccountNameArgs): boolean {
  return account.givenName === undefined && account.familyName === undefined;
}

/**
 * The name an acceptance's account carries. The two parts when either is sent (they win over a
 * `displayName` sent beside them); else, from an older client that sends one full name only, that
 * name cut at its last space, so a one-word name is refused for its missing family name exactly as a
 * two-field client's would be. Neither: the given name is missing.
 */
export function accountName(account: AccountNameArgs): ReturnType<typeof storedName> {
  if (!sentAsOneField(account)) {
    return storedName({
      givenName: account.givenName ?? '',
      familyName: account.familyName ?? '',
    });
  }
  return storedName(splitDisplayName(account.displayName ?? ''));
}

/**
 * The refusal of a name, the acceptance's and a staff change's alike: the `name_invalid` code every
 * client already sends back to the Account step, the closed reason beside it, and that reason's words, which an older client shows
 * because it prefers the server's message. A refusal of a name sent as one field (`oneField`) says it
 * in words for that one field, since that client has no given or family field to point at.
 */
export function refuseName(reason: NameRefusalReason, oneField = false): never {
  const message = (oneField ? ONE_FIELD_NAME_REFUSAL_MESSAGES : NAME_REFUSAL_MESSAGES)[reason];
  throw new ConvexError({ code: 'name_invalid', reason, message });
}

/**
 * The parts a profile from before the two fields gets (`profileNameBackfill`), or `null` when it
 * needs none: one that has a given name already, one being deleted or gone, and one with no name.
 * Its name is cut at the last space; a one-word name gets a given name and no family name. The
 * display name is never rewritten. **These parts are legacy, not held to the rule**: they are what
 * the split gives, so "- Smith" gets the given name "-", a part with no letter in it, and the one
 * check is that there is a given part at all.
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
