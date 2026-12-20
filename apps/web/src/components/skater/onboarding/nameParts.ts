/**
 * A person's name as a sign-in hands it over: the given name and the family name, apart. Clerk
 * holds them as `firstName` and `lastName`, filled by Google or Apple for an account made with one
 * and empty for an account made by email code. Kept apart until the point of use, so a form with
 * one full-name field joins them and one with two fields takes each.
 */
export type NameParts = { given: string; family: string };

export const NO_NAME: NameParts = { given: '', family: '' };

/** The two parts Clerk holds for `user`, each trimmed; empty where it holds none. */
export function clerkNameParts(
  user: { firstName?: string | null; lastName?: string | null } | null | undefined,
): NameParts {
  return { given: user?.firstName?.trim() ?? '', family: user?.lastName?.trim() ?? '' };
}

/** The parts as one full name, given first; a missing part leaves no stray space. */
export function joinNameParts({ given, family }: NameParts): string {
  return [given, family].filter((part) => part.length > 0).join(' ');
}
