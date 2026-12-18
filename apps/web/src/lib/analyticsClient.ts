import { analyticsAllowed } from '@skating/core';
import type { PostHog } from 'posthog-js';
import { useSyncExternalStore } from 'react';
import { env, isConfigured } from './env';
import { posthogOptions } from './posthogOptions';

/**
 * **PostHog, on a yes only** (B07-4). The one owner of the SDK on the website: nothing else
 * imports `posthog-js` at runtime, so until a signed-in skater has said yes to the current wording
 * the SDK is not even downloaded — no script, no request, no cookie, no storage, no identify.
 *
 * - **Starting** (a yes, read from Convex): load the SDK, initialize it opted out
 *   (`posthogOptions`), reset it if it last knew another account, opt in without a `$opt_in`
 *   event, and identify the Clerk user id — the only thing about a person PostHog is ever told.
 * - **Stopping** (a no, a sign-out, a pending deletion): opt out, reset, and sweep what the SDK kept
 *   in this browser — its cookie, its local and session storage, its consent marker. Done on every
 *   page a signed-out or refusing person opens, so what an older build stored (when analytics ran
 *   for everyone) goes the first time they come back.
 *
 * Components read the live client through {@link useAnalyticsClient}; `null` means "send nothing".
 */

/**
 * **Whether this build can count anything at all**: a PostHog token was built in. The one check
 * behind both starting PostHog (`AnalyticsBridge`) and asking the question (the welcome step and
 * the strip), so a build that can't count never asks, and nothing is saved for it.
 */
export function analyticsConfigured(): boolean {
  return isConfigured.posthog;
}

/** What the bridge should do, given what it knows so far. */
export type AnalyticsDecision =
  | { kind: 'none' } // no PostHog key in this build: never touch anything
  | { kind: 'wait' } // auth or the profile still resolving: change nothing yet
  | { kind: 'off' }
  | { kind: 'on'; userId: string };

/**
 * **The rule, as a pure function.** On only for a signed-in account whose profile says yes to the
 * current wording and isn't leaving (`analyticsAllowed`); off for signed out, a no, an old answer,
 * no answer, or no profile yet. While Clerk, Convex's session or the profile is still loading the
 * answer is *wait*, never off: acting on a half-loaded state would wipe a yes-sayer's identity on
 * every page load, and never on: nothing is sent on a guess.
 */
export function analyticsDecision(input: {
  configured: boolean;
  authLoaded: boolean;
  signedIn: boolean;
  userId: string | null | undefined;
  convexReady: boolean;
  profile: (Parameters<typeof analyticsAllowed>[0] & { clerkUserId?: string }) | null | undefined;
  /** The account this page last started counting ({@link analyticsStartedFor}), if any. */
  startedFor?: string | null;
}): AnalyticsDecision {
  if (!input.configured) return { kind: 'none' };
  if (!input.authLoaded) return { kind: 'wait' };
  if (!input.signedIn || !input.userId) return { kind: 'off' };
  // Another account is signed in than the one being counted: stop now, never wait for the new
  // account's profile while the old one's identity keeps collecting.
  if (input.startedFor && input.startedFor !== input.userId) return { kind: 'off' };
  if (!input.convexReady || input.profile === undefined) return { kind: 'wait' };
  if (input.profile === null || !analyticsAllowed(input.profile)) return { kind: 'off' };
  // A profile still answering for the account signed in before (a switch in this tab): its yes is
  // not this account's, so nobody is counted until this account's own profile arrives.
  if (input.profile.clerkUserId !== undefined && input.profile.clerkUserId !== input.userId) {
    return { kind: 'off' };
  }
  return { kind: 'on', userId: input.userId };
}

// ── The live client, as an external store ──────────────────────────────────────────────────

let live: PostHog | null = null;
const listeners = new Set<() => void>();

function publish(next: PostHog | null): void {
  if (live === next) return;
  live = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The opted-in client, or `null` when nothing may be sent. Server render: always `null`. */
export function useAnalyticsClient(): PostHog | null {
  return useSyncExternalStore(
    subscribe,
    () => live,
    () => null,
  );
}

// ── Starting and stopping ───────────────────────────────────────────────────────────────────

/** The SDK, once loaded and initialized (opted out). */
let sdk: Promise<PostHog> | null = null;
/** The account the latest decision wants counted, or null: a load that lands late checks it. */
let wanted: string | null = null;
/** The account the SDK was last told about on this page. */
let identified: string | null = null;
/**
 * The account signed in on this page, as last told ({@link noteAnalyticsAccount}, or a start for
 * it): whose answer a no or a yes asked for is.
 */
let account: string | null = null;
/**
 * Each account whose no this page is saving, or failed to save: none of them starts again until it
 * asks for a yes ({@link allowAnalytics}), whatever its stored answer still says. One account's
 * hold neither holds nor frees another signed in on the same page.
 */
const heldFor = new Set<string>();

/** Who is signed in on this page now (the bridge says, on every change), or null signed out. */
export function noteAnalyticsAccount(userId: string | null): void {
  account = userId;
}

/**
 * Load and initialize the SDK, once. Only ever called on a yes. A load that fails (offline, a
 * blocker) is not kept: the next start tries again.
 */
function loadSdk(): Promise<PostHog> {
  if (sdk === null) {
    const loading = import('posthog-js').then(({ default: posthog }) => {
      posthog.init(env.posthogKey, posthogOptions);
      return posthog;
    });
    sdk = loading;
    loading.catch(() => {
      if (sdk === loading) sdk = null;
    });
  }
  return sdk;
}

/** The account this page is counting, or about to: `null` once stopped. */
export function analyticsStartedFor(): string | null {
  return wanted;
}

/** Count this account, from now: load if need be, opt in, identify. Never rejects. */
export async function startAnalytics(userId: string): Promise<void> {
  account = userId;
  if (heldFor.has(userId)) return;
  wanted = userId;
  let posthog: PostHog;
  try {
    posthog = await loadSdk();
  } catch {
    // The SDK didn't load: nothing was sent and nothing is stored; a later start tries again.
    if (wanted === userId) wanted = null;
    return;
  }
  // A no, a sign-out or another account arrived while the SDK loaded: that decision wins.
  if (wanted !== userId) return;
  // Another account was counted in this browser: drop its identity before claiming this one, or
  // PostHog merges the two people. Reset comes first, then the opt-in — reset clears consent.
  const someoneElse =
    (identified !== null && identified !== userId) ||
    (posthog._isIdentified() && posthog.get_distinct_id() !== userId);
  // `true`: a new device id too, so the two people aren't tied together by one browser's id.
  if (someoneElse) posthog.reset(true);
  if (!posthog.has_opted_in_capturing()) posthog.opt_in_capturing({ captureEventName: false });
  if (identified !== userId) {
    posthog.identify(userId);
    identified = userId;
  }
  publish(posthog);
}

/** Stop counting at once, and clear what the SDK kept in this browser. */
export function stopAnalytics(): void {
  wanted = null;
  publish(null);
  if (sdk !== null) {
    sdk
      .then((posthog) => {
        // A yes that came back while this settled has already re-opted in: leave it be.
        if (wanted !== null) return;
        posthog.opt_out_capturing();
        posthog.reset(true);
        identified = null;
        sweepAnalyticsStorage();
      })
      // A load that failed has nothing to stop.
      .catch(() => {});
  }
  sweepAnalyticsStorage();
}

/**
 * **A no, before it is saved**: stop and clear in this browser first, and stay stopped on this
 * page even if the save fails — the stored yes is not a reason to start again until the person
 * asks for a yes ({@link allowAnalytics}).
 */
export function withdrawAnalytics(): void {
  if (account !== null) heldFor.add(account);
  stopAnalytics();
}

/**
 * **A yes, asked for**: lift this account's {@link withdrawAnalytics} hold; the stored answer starts
 * it.
 */
export function allowAnalytics(): void {
  if (account !== null) heldFor.delete(account);
}

/** Every key PostHog's browser SDK names starts with one of these. */
const POSTHOG_PREFIXES = ['ph_', '__ph_'];

/**
 * **Clear what PostHog kept in this browser**: its cookie (on this host and every parent domain it
 * may have set it on), and its keys in local and session storage — the persisted identity, the
 * session, the consent marker. Touches nothing that isn't PostHog's.
 */
export function sweepAnalyticsStorage(): void {
  if (typeof window === 'undefined') return;
  for (const which of ['localStorage', 'sessionStorage'] as const) {
    try {
      // Read inside the guard: a browser that blocks storage throws on the property itself.
      const store = window[which];
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key !== null && POSTHOG_PREFIXES.some((p) => key.startsWith(p))) keys.push(key);
      }
      for (const key of keys) store.removeItem(key);
    } catch {
      // Storage blocked (a private window, a strict browser): there is nothing of ours in it.
    }
  }
  let cookies: string;
  try {
    cookies = document.cookie;
  } catch {
    // Cookies blocked (a sandboxed frame): none of ours can be there either.
    return;
  }
  const names = cookies
    .split(';')
    .map((c) => c.split('=')[0]?.trim() ?? '')
    .filter((name) => POSTHOG_PREFIXES.some((p) => name.startsWith(p)));
  if (names.length === 0) return;
  const host = window.location.hostname;
  const parts = host.split('.');
  // The host itself, then each parent domain (`app.skate.report` → `.skate.report`), since the SDK
  // sets its cookie on the widest domain it can.
  const domains = [''].concat(
    parts.slice(0, -1).map((_, i) => `; domain=.${parts.slice(i).join('.')}`),
  );
  for (const name of names) {
    for (const domain of domains) {
      // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API isn't in every browser Gli serves, and this only expires a cookie
      document.cookie = `${name}=; Max-Age=0; path=/${domain}`;
    }
  }
}

/** Whether this page has asked for the SDK at all — the tests' "never downloaded". */
export function analyticsSdkRequested(): boolean {
  return sdk !== null;
}

/** Forget this page's state — for tests. */
export function resetAnalyticsClientForTests(): void {
  live = null;
  sdk = null;
  wanted = null;
  identified = null;
  account = null;
  heldFor.clear();
  listeners.clear();
}
