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
 * A session that ends on its own (it expired, or Clerk reports a sign-out from another tab) is
 * different: the page this tab was on is kept for the person whose session it was, so signing back
 * in here lands there, an `/admin` page included, rather than on the map (founder, 2026-12-17). A
 * *Sign out* pressed in this tab is someone leaving, so it keeps nothing (`noteSigningOut`).
 *
 * Kept in `sessionStorage`, so it lives as long as the tab and no longer, and only for half an hour:
 * someone who wandered off and signed in later from the home page shouldn't be thrown back to a page
 * they've forgotten. The clock starts again at sign-in, so a new account's way in has its own half
 * hour (`claimReturnPath`). The page a session ended on has no clock: the tab sat at sign-in for
 * its owner, however long that took. Only a path on this site is ever kept or returned
 * (`lib/sitePath`), never an address elsewhere.
 */

import { sitePath } from './sitePath';

const KEY = 'gli-return-to';

/** How long a remembered page stays worth going back to. */
export const RETURN_PATH_MAX_AGE_MS = 30 * 60_000;

/**
 * Paths that are never worth coming back to: the way in itself (the callback from Google or Apple
 * included: a new account reaches the way in from there, and remembering it would overwrite the
 * page they were really going to), and the home page.
 */
const NOT_A_DESTINATION =
  /^\/(?:sign-in|sign-up|sso-callback|onboarding|terms|know-before-you-go|welcome)?(?:[/?#]|$)/;

/**
 * `path` as a page on this site worth returning to (`lib/sitePath`, and not the way in or home), or
 * `null`.
 */
function returnPathOf(path: unknown): string | null {
  const kept = sitePath(path);
  return kept !== null && !NOT_A_DESTINATION.test(kept) ? kept : null;
}

/** Whether `path` is a page on this site worth returning to. */
export function isReturnPath(path: string): boolean {
  return returnPathOf(path) !== null;
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    // A browser that refuses storage (a locked-down profile) just lands on the map, as before.
    return null;
  }
}

/** What's kept: the page, when, for whom (`null`: whoever signs in), and whether the clock runs. */
interface Kept {
  path: string;
  at: number;
  owner: string | null;
  /** The page a session ended on: kept for its owner with no half-hour clock. */
  ended?: true;
}

function write(kept: Kept): void {
  try {
    storage()?.setItem(KEY, JSON.stringify(kept));
  } catch {
    // Full or refused: nothing to remember, nothing broken.
  }
}

/**
 * Remembers `path` (path, search and hash) as where this visitor was going: for `owner` (a Clerk user
 * id) alone, or, `null`, for whoever signs in next. `ended` marks the page a session ended on, kept
 * for `owner` until they sign back in here.
 */
export function rememberReturnPath(
  path: string,
  owner: string | null = null,
  now: number = Date.now(),
  ended = false,
): void {
  const kept = returnPathOf(path);
  if (kept === null) return;
  write({ path: kept, at: now, owner, ...(ended && owner !== null && { ended: true as const }) });
}

/** Reads what's kept, without forgetting it; `null` for nothing or nothing readable. */
function read(raw: string | null): Kept | null {
  if (raw === null) return null;
  try {
    const kept = JSON.parse(raw) as Partial<Record<keyof Kept, unknown>>;
    const { path, at, owner, ended } = kept;
    if (typeof path !== 'string' || typeof at !== 'number') return null;
    return {
      path,
      at,
      // Anything but a string owner (none, `null`) is a signed-out visitor's page: anyone's.
      owner: typeof owner === 'string' ? owner : null,
      ...(ended === true && typeof owner === 'string' && { ended: true as const }),
    };
  } catch {
    return null;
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
  const kept = read(raw);
  if (kept === null) return null;
  if (kept.owner !== null && kept.owner !== owner) return null;
  if (kept.at > now || (!kept.ended && now - kept.at > RETURN_PATH_MAX_AGE_MS)) return null;
  return returnPathOf(kept.path);
}

/**
 * The page a signed-out visitor was going to, left where it is: what the sign-in card says is waiting
 * for them. `null` for nothing, one gone stale, or one kept for a person whose session ended here
 * (this browser may be in someone else's hands now).
 */
export function peekVisitorPath(now: number = Date.now()): string | null {
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(KEY) ?? null;
  } catch {
    return null;
  }
  const kept = read(raw);
  if (kept === null || kept.owner !== null) return null;
  if (kept.at > now || now - kept.at > RETURN_PATH_MAX_AGE_MS) return null;
  return returnPathOf(kept.path);
}

/**
 * At sign-in: a page a signed-out visitor was going to becomes `owner`'s, and its half hour starts
 * again, so the way in (the steps a new account takes) doesn't eat it. A page someone else's is left
 * for `takeReturnPath` to refuse.
 */
export function claimReturnPath(owner: string, now: number = Date.now()): void {
  const store = storage();
  if (!store) return;
  let raw: string | null = null;
  try {
    raw = store.getItem(KEY);
  } catch {
    return;
  }
  const kept = read(raw);
  if (kept === null || kept.owner !== null) return;
  if (kept.at > now || now - kept.at > RETURN_PATH_MAX_AGE_MS) return;
  write({ path: kept.path, at: now, owner });
}

/** A *Sign out* pressed in this tab, not yet seen through by the gate. */
let signingOut = false;

/**
 * *Sign out* was pressed in this tab: forget the page, and tell the gate the session about to end
 * is someone leaving, not a session running out, so it keeps nothing (`AuthGate`). Undone by
 * `signOutFailed` when Clerk doesn't answer.
 */
export function noteSigningOut(): void {
  signingOut = true;
  forgetReturnPath();
}

/** Clerk didn't sign anyone out: a session that ends later is one running out again. */
export function signOutFailed(): void {
  signingOut = false;
}

/** Whether the session that just ended was signed out from this tab; answered once. */
export function takeSigningOut(): boolean {
  const was = signingOut;
  signingOut = false;
  return was;
}

/** Forgets the remembered page, whoever it was for. */
export function forgetReturnPath(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Refused storage holds nothing to forget.
  }
}
