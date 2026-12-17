/**
 * **Where someone was going** (B07 §7.1): a link from a group email to a report, a bookmark to a
 * lake. The gate sends a signed-out visitor to sign in, and a signed-in skater to a step of the way
 * in (new terms, the season's questions); this remembers the page so that, once they're through,
 * they land on it instead of the map.
 *
 * A page remembered for a signed-in skater is theirs: it's kept with their Clerk user id and given
 * back to no one else. A page a signed-out visitor was going to goes to whoever signs in from that
 * tab, which is the point. Either is forgotten when a signed-in person signs out or changes: every
 * *Sign out* button forgets it (`lib/sheetOwner`'s `useSignOut`), and the gate forgets it when Clerk
 * reports the session gone, as after a sign-out in another tab (`AuthGate`). So a page never outlives
 * the session it was remembered in to reach the next person at this browser. (Not `accountScoped`,
 * whose change of person includes signing in, the very moment the page is wanted.)
 *
 * Kept in `sessionStorage`, so it lives as long as the tab and no longer, and only for half an hour:
 * someone who wandered off and signed in later from the home page shouldn't be thrown back to a page
 * they've forgotten. Only a path on this site is ever kept or returned, never an address elsewhere.
 */

const KEY = 'gli-return-to';

/** How long a remembered page stays worth going back to. */
export const RETURN_PATH_MAX_AGE_MS = 30 * 60_000;

/** Paths that are never worth coming back to: the way in itself, and the home page. */
const NOT_A_DESTINATION =
  /^\/(?:sign-in|sign-up|onboarding|terms|know-before-you-go|welcome)?(?:[/?#]|$)/;

/**
 * Whether `path` is a page on this site worth returning to: one leading `/` (a `//host` or `/\host`
 * is another site), no control characters, and not the way in.
 */
export function isReturnPath(path: string): boolean {
  return (
    path.startsWith('/') &&
    !path.startsWith('//') &&
    !path.startsWith('/\\') &&
    // biome-ignore lint/suspicious/noControlCharactersInRegex: refusing them is the point
    !/[\u0000-\u001f\u007f]/.test(path) &&
    !NOT_A_DESTINATION.test(path)
  );
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    // A browser that refuses storage (a locked-down profile) just lands on the map, as before.
    return null;
  }
}

/**
 * Remembers `path` (path, search and hash) as where this visitor was going: for `owner` (a Clerk user
 * id) alone, or, `null`, for whoever signs in next.
 */
export function rememberReturnPath(
  path: string,
  owner: string | null = null,
  now: number = Date.now(),
): void {
  if (!isReturnPath(path)) return;
  try {
    storage()?.setItem(KEY, JSON.stringify({ path, at: now, owner }));
  } catch {
    // Full or refused: nothing to remember, nothing broken.
  }
}

/**
 * The remembered page for `owner` (the signed-in Clerk user id), once — it's forgotten as it's read
 * — or `null`. A page remembered for someone else is forgotten, never given.
 */
export function takeReturnPath(owner: string | null, now: number = Date.now()): string | null {
  const store = storage();
  if (!store) return null;
  let raw: string | null = null;
  try {
    raw = store.getItem(KEY);
    store.removeItem(KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const kept = JSON.parse(raw) as { path?: unknown; at?: unknown; owner?: unknown };
    const { path, at } = kept;
    if (typeof path !== 'string' || typeof at !== 'number') return null;
    // Anything but a string owner (none, `null`) is a signed-out visitor's page: anyone's.
    if (typeof kept.owner === 'string' && kept.owner !== owner) return null;
    if (now - at > RETURN_PATH_MAX_AGE_MS || at > now) return null;
    return isReturnPath(path) ? path : null;
  } catch {
    return null;
  }
}

/** Forgets the remembered page, whoever it was for. */
export function forgetReturnPath(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Refused storage holds nothing to forget.
  }
}
