/**
 * **Walking Clerk's users by creation time**, newest first: what every walk of `GET /v1/users` pages by
 * (the ban-lock reconcile's locked users, the sign-in methods' whole list). Each page asks for what was
 * created at or before the last one's millisecond (`created_at_before`, strict, so one more) and skips
 * the ids already read there, so ties across a page boundary are read once each. Defined whatever
 * happens to any one user meanwhile, which Clerk's `starting_after` cursor isn't said to be
 * (`clerkReconcile.readUsers`).
 */

/** Where a walk is: the next page's `created_at_before` (absent: the newest), and the ids read just under it. */
export interface ClerkPlace {
  before: number | undefined;
  seen: string[];
}

export const CLERK_START: ClerkPlace = { before: undefined, seen: [] };

export type ClerkNext =
  | { kind: 'last' }
  | { kind: 'next'; place: ClerkPlace }
  /** The walk can't go on past this page. */
  | { kind: 'stuck'; failure: string };

/**
 * What follows a page (pure). `listed` is how many entries Clerk answered with, read or not: a page
 * shorter than `limit` is the last.
 */
export function nextClerkPage(
  place: ClerkPlace,
  page: { users: readonly { id: string; createdAt: number | null }[]; listed: number },
  limit: number,
): ClerkNext {
  if (page.listed < limit) return { kind: 'last' };
  const edge = page.users.at(-1)?.createdAt ?? null;
  if (edge === null) {
    return { kind: 'stuck', failure: 'a full page whose last user has no creation time' };
  }
  // A full page that adds no one is more than a page of users created in one millisecond.
  const already = new Set(place.seen);
  if (page.users.every((u) => already.has(u.id))) {
    return { kind: 'stuck', failure: `more than ${limit} users share one creation time` };
  }
  const atEdge = page.users.filter((u) => u.createdAt === edge).map((u) => u.id);
  return {
    kind: 'next',
    place: {
      before: edge + 1,
      seen: place.before === edge + 1 ? [...new Set([...place.seen, ...atEdge])] : atEdge,
    },
  };
}
