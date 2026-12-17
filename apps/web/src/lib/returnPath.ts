/**
 * **Where a signed-out visitor was going** (B07 §7.1): a link from a group email to a report, a
 * bookmark to a lake. The gate sends them to sign in; this remembers the page so that, once they're
 * through (sign-in, or the whole way in for a new account), they land on it instead of the map.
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

/** Remembers `path` (path, search and hash) as where this visitor was going. */
export function rememberReturnPath(path: string, now: number = Date.now()): void {
  if (!isReturnPath(path)) return;
  try {
    storage()?.setItem(KEY, JSON.stringify({ path, at: now }));
  } catch {
    // Full or refused: nothing to remember, nothing broken.
  }
}

/** The remembered page, once — it's forgotten as it's read — or `null`. */
export function takeReturnPath(now: number = Date.now()): string | null {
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
    const { path, at } = JSON.parse(raw) as { path?: unknown; at?: unknown };
    if (typeof path !== 'string' || typeof at !== 'number') return null;
    if (now - at > RETURN_PATH_MAX_AGE_MS || at > now) return null;
    return isReturnPath(path) ? path : null;
  } catch {
    return null;
  }
}
