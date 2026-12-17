/**
 * **Where a skater's way in goes next** (D298, B03 §9.3): the one routing rule both apps' gates share
 * (it replaced the risk acknowledgment's `resolveAuthRoute`, D295). Pure, so each
 * gate's table is unit-testable without a render harness, and the web (paths) and mobile
 * (`Stack.Protected` groups) can only differ in how they draw a state, never in which one it is.
 *
 * First match wins:
 *
 * | # | Condition | Route |
 * |---|---|---|
 * | 1 | Clerk not loaded | `loading` |
 * | 2 | signed out | `auth` |
 * | — | `hold === 'receipt'` | `receipt` |
 * | — | Convex refused the sign-in (`convex === 'refused'`) | `signInFailed` |
 * | 1 | `profile` still `undefined` | `loading` |
 * | 1 | `profile === null`, Convex not yet confirmed | `loading` |
 * | 3 | `profile === null`, Convex confirmed | `account` |
 * | 4 | a deletion is pending, or the account can't act at `now` (`canActNow`) | `app` |
 * | 5 | `needsProfileSetup(profile)` (a canceled deletion's emptied row) | `account` |
 * | 1 | `watch` still `undefined` | `loading` |
 * | 6 | `profile.termsVersion !== TERMS.version` | `terms` |
 * | 7 | `knowBeforeYouGoDue(profile.knowBeforeYouGoAt, watch) !== null` | `questions` |
 * | 8 | `profile.welcomeStep` set | `welcome` |
 * | 9 | otherwise | `app` |
 *
 * **The receipt hold is an input**, decided here so the two gates can't hold differently. *Record
 * acceptance* changes the profile at once (a new row, or its terms version), which would route past
 * the receipt before the skater has read it; so a successful acceptance sets the client's hold, and
 * while it is set the rule answers `receipt` — "stay on the screen you're on" (the web's
 * `/onboarding?step=terms` or `/terms`, the phone's current group) — for any signed-in caller,
 * whatever the profile query says, even mid-reload. The receipt's own button clears it (*Start the
 * questions* or *Continue*) and a sign-out does, and the route takes over. Placed after `auth` so a
 * signed-out session never sees a receipt, and before everything else because the acceptance that set
 * it is newer than any profile the query may still be returning.
 *
 * A pending deletion goes to `app` before any consent check: it is read-only, its cancel lives in
 * Settings, and walking someone who is leaving through the questions to reach it would be absurd.
 *
 * So does an account the server's profile gate refuses right now — banned, being finalized, gone, or
 * suspended at `now` (core's `canActNow`, the very rule `lib/auth.ts`'s `requireProfile` applies). The
 * acceptance and the completion refuse it, so the consent steps would trap it with nothing it can do;
 * the app is where its read-only view and the support screen (its appeal) are. When the suspension
 * lapses the same rule lets the consent checks apply again — each gate re-reads the rule then
 * (`entryRouteRecheckIn`). `now` is an argument, so the rule stays pure.
 *
 * **`now` is the device's clock; the server's is the one that counts.** The rule judges a suspension
 * at `now` exactly, as the server does, with no margin, so with a correct clock a lapsed suspension
 * goes straight on to whatever consent it owes. A device clock running ahead of the server's shows
 * that consent step early, in a suspension's last moments: its button is refused in the server's own
 * words ("Account is suspended", a toast) until the suspension really ends, and then it works. That
 * clears by itself and needs no reload, so nothing on the client remembers a refusal to route by
 * (B03 §9.17).
 *
 * The watch is only awaited past row 5, so a signed-out, new or leaving skater never waits on it.
 *
 * **Clerk saying "signed in" is not Convex saying so.** Clerk signs the person in; Convex then has
 * to accept the token Clerk hands it, and until it does every query runs as nobody — so
 * `profiles.current` answers `null` for an account that exists. Read alone, that null is "no row"
 * and sends an existing skater to *Create your account*, which is what a misconfigured issuer did on
 * dev (2026-12-16). So the rule also takes what Convex says about the sign-in (`convex`, read by
 * `readConvexSignIn` below): a null profile means "no row" only once Convex has confirmed the
 * session, and a sign-in Convex has refused gets its own answer, `signInFailed` — a screen that
 * says so and offers a retry and a sign-out. The refusal sits after the receipt hold, which keeps
 * its precedence (it is the newest thing the client knows), and before the profile, because a
 * refused session's profile is the anonymous answer, not the account's. While Convex is still
 * settling, a profile already in hand (a loaded app whose token is being refreshed) keeps routing
 * as it was, so a refresh never swaps a working screen for a hold.
 */

import { type KnowBeforeYouGoWatch, knowBeforeYouGoDue } from './knowBeforeYouGoSeason';
import { TERMS } from './legal/terms';
import { canActNow, isSuspendedNow, needsProfileSetup } from './profile';
import type { UserStatus } from './types';

export type EntryRoute =
  | 'loading'
  | 'auth'
  | 'receipt'
  | 'account'
  | 'terms'
  | 'questions'
  | 'welcome'
  | 'app'
  | 'signInFailed';

/**
 * What Convex says about the current Clerk sign-in, as the gates read it:
 *
 * - `confirmed` — Convex accepted the token; queries run as the account.
 * - `settling` — no final word yet: the first answer is on its way, a token is being re-asked for, the
 *   socket is down (a refusal heard offline is the token fetch failing, not the server saying no), or
 *   the one quiet retry a first refusal gets is under way.
 * - `refused` — the backend, reachable, said no and said it again after a retry; or it never answers
 *   and keeps dropping the socket on each try (`CONVEX_SILENT_DROPS_BEFORE_REFUSED`).
 */
export type ConvexSignIn = 'settling' | 'confirmed' | 'refused';

/** The `signInFailed` screen's words, one set for both apps. Draft copy, pending the founder's pass. */
export const SIGN_IN_FAILED_COPY = {
  kicker: 'Sign-in',
  heading: 'We couldn’t sign you in',
  lede: 'Something went wrong on our end, so we can’t open your account right now. Nothing’s been lost. Try again in a minute, or sign out and back in.',
  retry: 'Try again',
  signOut: 'Sign out',
} as const;

/**
 * How many times the socket may drop, while Convex still hasn't confirmed this sign-in (or the
 * gate's quiet retry of it), before the silence counts as a refusal.
 *
 * **Why a count, and why 4.** A token the backend won't take gets no answer at all: the backend
 * closes the socket (1006, no message) 40–200 ms after each `Authenticate`, the client reconnects on
 * its backoff, sends the token again, and is dropped again — for good, with `isLoading` never leaving
 * `true`. Recorded against dev on 2026-12-16 (a made-up issuer, and the real issuer with a bad
 * signature), the reconnects came after about 1.3, 1.7, 5.4, 10.8, 20.8 and 15.7 s; a throwaway
 * local backend does the same (1.5, 2.3, 4.9, 7.5, 13.9 s). So the first screen shows about 9–11 s
 * in. Fewer would catch a flaky first connection; more would leave a person on the loading screen
 * for 20 s and then 40.
 *
 * It counts drops of a socket that opened, never time: offline, or on a link that never connects, the
 * socket doesn't open, the count stays at 0, and the existing offline hold is what shows. It counts
 * only until Convex confirms the session and starts again from 0 if it ever stops confirming, so
 * drops over a long healthy session never add up to the screen. A link that drops four times before
 * its first answer (a train tunnel) may see the failure screen; that is accepted only because the
 * screen leaves by itself the moment Convex confirms.
 */
export const CONVEX_SILENT_DROPS_BEFORE_REFUSED = 4;

/**
 * The same count after a *Try again* the person pressed: one drop without an answer is enough.
 *
 * The backend has already shown the pattern by then, and Convex's reconnect backoff isn't reset by a
 * retry: the gaps go on at about 8, 16, 16 and 16 s, so waiting for four more drops would hold the
 * splash for about a minute after the press. One drop is the next reconnect's answer, within one of
 * those gaps. The gate's quiet automatic retry keeps the first attempt's count, since nobody asked
 * for it and a flaky first connection deserves the same patience.
 */
export const CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN = 1;

/** A snapshot of the client's socket: whether it is up, and how many times it has ever opened. */
export interface SocketSnapshot {
  connected: boolean;
  /** Convex's `connectionState().connectionCount`: it only ever grows. */
  opens: number;
}

/**
 * How many times the socket has dropped between two snapshots. Every open but a still-open last one
 * has dropped, so it is the opens in between, plus one if the socket was up at the start, minus one
 * if it is up now. Read from snapshots rather than counted from events, so a render that skips a
 * change can't lose one.
 */
export function socketDropsSince(from: SocketSnapshot, to: SocketSnapshot): number {
  return Math.max(0, to.opens - from.opens + (from.connected ? 1 : 0) - (to.connected ? 1 : 0));
}

/**
 * Reads `useConvexAuth()` (`isLoading`, `isAuthenticated`) and the socket into a {@link ConvexSignIn}.
 *
 * Convex 1.50's own state can't be read raw, and why is in its provider (`ConvexProviderWithAuth`):
 *
 * - **A refusal and a sign-in look the same.** After a sign-out the provider holds `false`, and
 *   nothing resets it when Clerk signs someone in, so between the sign-in and the server's first
 *   answer it reports `isLoading: false, isAuthenticated: false` — exactly what a refusal reports.
 *   The gates fix that at the source (each app's `convexSignIn` makes Convex start every new Clerk
 *   session from "loading"), and the quiet retry below covers anything that still gets through.
 * - **A failed token fetch reads as a refusal.** Convex re-asks Clerk for a token about every
 *   minute; offline, Clerk has none to give, and Convex reports `isAuthenticated: false` and stops
 *   asking. That's not the server refusing anyone, so a `false` only counts while the socket is up
 *   (`isConnected`).
 * - **A refresh is never a refusal.** Convex keeps `isAuthenticated: true` while it re-asks for a
 *   token (its `isRefreshing`) and only drops it when it has given up.
 *
 * - **A token the backend won't take gets no answer at all.** The backend drops the socket after
 *   each try and Convex stays "loading" for good (`CONVEX_SILENT_DROPS_BEFORE_REFUSED` has the
 *   recording). So while Convex is silent, `drops` — the socket's drops since this attempt began
 *   (`socketDropsSince`) — reaching that count is a refusal too, or a single drop once the person
 *   has pressed *Try again* (`afterTryAgain`, `CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN`). No quiet retry
 *   there: the drops already were the retries, and a second round would only double the wait.
 *
 * A first "no" is retried once, quietly (`retried`: false until the gate has spent it, reset
 * when Convex confirms or Clerk signs out): a laptop waking from sleep reconnects before Convex has
 * asked Clerk for a fresh token, and that should come back on its own, not as a failure screen.
 */
export function readConvexSignIn({
  isLoading,
  isAuthenticated,
  isConnected,
  retried,
  drops,
  afterTryAgain,
}: {
  isLoading: boolean;
  isAuthenticated: boolean;
  isConnected: boolean;
  retried: boolean;
  /** The socket's drops since this sign-in attempt (or retry) began, while Convex hasn't confirmed. */
  drops: number;
  /** This attempt is a *Try again* the person pressed, not a first sign-in or the quiet retry. */
  afterTryAgain: boolean;
}): ConvexSignIn {
  if (isAuthenticated) return 'confirmed';
  if (isLoading) {
    const enough = afterTryAgain
      ? CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN
      : CONVEX_SILENT_DROPS_BEFORE_REFUSED;
    return drops >= enough ? 'refused' : 'settling';
  }
  if (!isConnected || !retried) return 'settling';
  return 'refused';
}

/** The welcome steps a new or re-introduced account still has ahead of it. */
export type WelcomeStep = 'home' | 'profile';

/** The receipt hold, set by a successful acceptance; `null` when nothing is held. */
export type EntryHold = 'receipt' | null;

/** The fields of `profiles.current` the rule reads. */
export interface EntryProfile {
  displayName?: string;
  /** The profile gate's inputs (`canActNow`); absent reads as active. */
  status?: UserStatus;
  suspendedUntil?: number;
  deletionRequestedAt?: number;
  termsVersion?: string;
  knowBeforeYouGoAt?: number;
  welcomeStep?: WelcomeStep;
}

export function resolveEntryRoute({
  isLoaded,
  isSignedIn,
  profile,
  watch,
  hold = null,
  convex,
  now,
}: {
  isLoaded: boolean;
  // Clerk reports `isSignedIn` as `undefined` until `isLoaded`; read as signed out.
  isSignedIn: boolean | undefined;
  // `undefined` = still resolving; `null` = signed in with no profile row.
  profile: EntryProfile | null | undefined;
  // `undefined` = still resolving; `null` = no season has opened (or the last one was reset).
  watch: KnowBeforeYouGoWatch | null | undefined;
  hold?: EntryHold;
  /** What Convex says about this sign-in (`readConvexSignIn`). */
  convex: ConvexSignIn;
  /** The instant a suspension is judged at (the caller's clock). */
  now: number;
}): EntryRoute {
  if (!isLoaded) return 'loading';
  if (!isSignedIn) return 'auth';
  if (hold === 'receipt') return 'receipt';
  if (convex === 'refused') return 'signInFailed';
  if (profile === undefined) return 'loading';
  // "No row" only from a session Convex accepted: refused or unconfirmed, a null is the anonymous answer.
  if (profile === null) return convex === 'confirmed' ? 'account' : 'loading';
  if (profile.deletionRequestedAt !== undefined) return 'app';
  if (!canActNow(profile, now)) return 'app';
  if (needsProfileSetup(profile)) return 'account';
  if (watch === undefined) return 'loading';
  if (profile.termsVersion !== TERMS.version) return 'terms';
  if (knowBeforeYouGoDue(profile.knowBeforeYouGoAt, watch) !== null) return 'questions';
  if (profile.welcomeStep !== undefined) return 'welcome';
  return 'app';
}

/** The longest delay a browser or React Native timer keeps (2^31 − 1 ms); a longer one fires at once. */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

/**
 * When a gate should read `resolveEntryRoute` again on its own, in ms from `now`, or `null` when
 * nothing time-bound is pending: a suspension with an end lapses then, and the consent checks apply
 * again. Capped at `MAX_TIMER_DELAY_MS` (a longer suspension just wakes the gate early, and it asks
 * again); one past the end, so the rule reads it as lapsed.
 */
export function entryRouteRecheckIn(
  profile: EntryProfile | null | undefined,
  now: number,
): number | null {
  if (!profile || !isSuspendedNow(profile, now) || profile.suspendedUntil === undefined) {
    return null;
  }
  return Math.min(profile.suspendedUntil - now + 1, MAX_TIMER_DELAY_MS);
}
