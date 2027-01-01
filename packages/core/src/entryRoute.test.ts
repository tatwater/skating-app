import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CONVEX_SILENT_DROPS_AFTER_TRY_AGAIN as AFTER_TRY_AGAIN,
  type ConvexSignIn,
  type EntryProfile,
  type EntryRoute,
  entryRouteRecheckIn,
  MAX_TIMER_DELAY_MS,
  readConvexSignIn,
  resolveEntryRoute,
  CONVEX_SILENT_DROPS_BEFORE_REFUSED as SILENT,
  socketDropsSince,
} from './entryRoute';
import { KNOW_BEFORE_YOU_GO_EARLY_MS, knowBeforeYouGoDue } from './knowBeforeYouGoSeason';
import { TERMS } from './legal/terms';
import { canActNow, DELETED_DISPLAY_NAME } from './profile';

// Pinned instants (D243).
const OPENED = Date.UTC(2027, 10, 20, 14);
const watch = { openedAt: OPENED };
const ANSWERED_THIS_SEASON = OPENED - 10 * 24 * 60 * 60 * 1000;
const ANSWERED_LAST_SEASON = OPENED - 300 * 24 * 60 * 60 * 1000;
/** The instant the gate reads the rule at. */
const NOW = OPENED + 5 * 24 * 60 * 60 * 1000;

/** A live account with the current terms and this season's answers: the one that reaches the app. */
const done: EntryProfile = {
  displayName: 'Kate Donovan',
  termsVersion: TERMS.version,
  knowBeforeYouGoAt: ANSWERED_THIS_SEASON,
};

const signedIn = { isLoaded: true, isSignedIn: true, convex: 'confirmed', now: NOW } as const;
/** Signed in, against the open watch unless a second argument (even `undefined`) says otherwise. */
const route = (
  profile: EntryProfile | null | undefined,
  ...w: [] | [typeof watch | null | undefined]
) => resolveEntryRoute({ ...signedIn, profile, watch: w.length === 0 ? watch : w[0] });

describe('resolveEntryRoute, row by row', () => {
  it('1: holds on loading until Clerk is ready, whatever else is known', () => {
    expect(
      resolveEntryRoute({
        convex: 'confirmed',
        isLoaded: false,
        isSignedIn: true,
        profile: done,
        watch,
        now: NOW,
      }),
    ).toBe('loading');
    expect(
      resolveEntryRoute({
        convex: 'confirmed',
        isLoaded: false,
        isSignedIn: undefined,
        profile: undefined,
        watch,
        now: NOW,
      }),
    ).toBe('loading');
  });

  it('2: sends a signed-out caller to auth', () => {
    expect(
      resolveEntryRoute({
        convex: 'confirmed',
        isLoaded: true,
        isSignedIn: false,
        profile: done,
        watch,
        now: NOW,
      }),
    ).toBe('auth');
    expect(
      resolveEntryRoute({
        convex: 'confirmed',
        isLoaded: true,
        isSignedIn: undefined,
        profile: undefined,
        watch,
        now: NOW,
      }),
    ).toBe('auth');
  });

  it('1: holds on loading while the profile query resolves', () => {
    expect(route(undefined)).toBe('loading');
  });

  it('3: sends a signed-in caller with no row to the Account step', () => {
    expect(route(null)).toBe('account');
    expect(route(null, undefined)).toBe('account');
  });

  it('4: lets a pending deletion into the (read-only) app before any consent check', () => {
    const leaving: EntryProfile = {
      displayName: DELETED_DISPLAY_NAME,
      deletionRequestedAt: Date.UTC(2027, 11, 1),
    };
    expect(route(leaving)).toBe('app');
    expect(route(leaving, undefined)).toBe('app');
    expect(route({ ...leaving, welcomeStep: 'home' }, null)).toBe('app');
  });

  it('4: lets an account the profile gate refuses into the (read-only) app, never the consent steps', () => {
    // Each would be refused by acceptTerms or completeKnowBeforeYouGo (`requireProfile`), so the
    // consent steps would trap it; the app holds its read-only view and the support screen.
    const stale: EntryProfile = { displayName: 'Kate', knowBeforeYouGoAt: undefined };
    for (const status of ['banned', 'deleting', 'deleted'] as const) {
      expect(route({ ...stale, status })).toBe('app');
      expect(route({ ...stale, status }, undefined)).toBe('app');
      expect(route({ ...stale, status, displayName: DELETED_DISPLAY_NAME })).toBe('app');
    }
    expect(route({ ...stale, status: 'suspended' })).toBe('app');
    expect(route({ ...stale, status: 'suspended', suspendedUntil: NOW + 1 })).toBe('app');
    expect(route({ ...done, status: 'suspended', welcomeStep: 'home' })).toBe('app');
  });

  it('4: puts a lapsed suspension through the consent checks again', () => {
    const lapsed: EntryProfile = {
      displayName: 'Kate',
      status: 'suspended',
      suspendedUntil: NOW,
    };
    expect(route(lapsed)).toBe('terms');
    expect(route({ ...lapsed, termsVersion: TERMS.version })).toBe('questions');
    expect(route({ ...done, status: 'suspended', suspendedUntil: NOW - 1 })).toBe('app');
    expect(route({ ...lapsed, suspendedUntil: NOW + 1 })).toBe('app');
    expect(route({ ...done, status: 'active' })).toBe('app');
    expect(route({ ...done, status: 'active', termsVersion: undefined })).toBe('terms');
  });

  it('4: judges a suspension at the given instant exactly, as the server does', () => {
    // No margin: a just-lapsed suspension goes straight on to the consent it owes, never the app.
    const ended = (ago: number): EntryProfile => ({
      displayName: 'Kate',
      status: 'suspended',
      suspendedUntil: NOW - ago,
    });
    expect(route(ended(-1))).toBe('app');
    expect(route(ended(0))).toBe('terms');
    expect(route(ended(1))).toBe('terms');
  });

  it('5: sends a canceled deletion’s emptied row back to the Account step', () => {
    expect(route({ ...done, displayName: DELETED_DISPLAY_NAME })).toBe('account');
    expect(route({ displayName: DELETED_DISPLAY_NAME }, undefined)).toBe('account');
  });

  it('1: holds on loading past row 5 while the watch query resolves', () => {
    expect(route(done, undefined)).toBe('loading');
    expect(route({ displayName: 'Kate' }, undefined)).toBe('loading');
  });

  it('6: sends missing or stale terms to the terms', () => {
    expect(route({ displayName: 'Kate' })).toBe('terms');
    expect(route({ ...done, termsVersion: '2026-01-01' })).toBe('terms');
    // An older build, after its skater accepted newer terms somewhere else.
    expect(route({ ...done, termsVersion: '2999-01-01' })).toBe('terms');
  });

  it('7: sends never-answered or last-season answers to the questions', () => {
    expect(route({ ...done, knowBeforeYouGoAt: undefined })).toBe('questions');
    expect(route({ ...done, knowBeforeYouGoAt: undefined }, null)).toBe('questions');
    expect(route({ ...done, knowBeforeYouGoAt: ANSWERED_LAST_SEASON })).toBe('questions');
    expect(route({ ...done, knowBeforeYouGoAt: OPENED - KNOW_BEFORE_YOU_GO_EARLY_MS })).toBe('app');
    expect(route({ ...done, knowBeforeYouGoAt: ANSWERED_LAST_SEASON }, null)).toBe('app');
  });

  it('8: sends a new account with Home or Profile ahead to the welcome steps', () => {
    expect(route({ ...done, welcomeStep: 'home' })).toBe('welcome');
    expect(route({ ...done, welcomeStep: 'profile' })).toBe('welcome');
  });

  it('9: lets everyone else into the app', () => {
    expect(route(done)).toBe('app');
    expect(route(done, null)).toBe('app');
  });

  it('holds the receipt for a signed-in caller, whatever the queries say, until it is cleared', () => {
    for (const profile of [undefined, null, done, { displayName: 'Kate' }]) {
      for (const w of [undefined, null, watch]) {
        expect(resolveEntryRoute({ ...signedIn, profile, watch: w, hold: 'receipt' })).toBe(
          'receipt',
        );
      }
    }
    expect(resolveEntryRoute({ ...signedIn, profile: done, watch, hold: null })).toBe('app');
    expect(
      resolveEntryRoute({
        convex: 'confirmed',
        isLoaded: true,
        isSignedIn: false,
        profile: done,
        watch,
        hold: 'receipt',
        now: NOW,
      }),
    ).toBe('auth');
    expect(
      resolveEntryRoute({
        convex: 'confirmed',
        isLoaded: false,
        isSignedIn: true,
        profile: done,
        watch,
        hold: 'receipt',
        now: NOW,
      }),
    ).toBe('loading');
  });
});

describe('the Convex sign-in, row by row', () => {
  const at = (convex: ConvexSignIn, profile: EntryProfile | null | undefined) =>
    resolveEntryRoute({ ...signedIn, convex, profile, watch });

  it('sends a refused sign-in to the failure screen, whatever the profile query says', () => {
    for (const profile of [undefined, null, done, { displayName: 'Kate' }]) {
      expect(at('refused', profile)).toBe('signInFailed');
    }
  });

  it('holds a null profile on loading until Convex confirms the session', () => {
    expect(at('settling', null)).toBe('loading');
    expect(at('confirmed', null)).toBe('account');
  });

  it('keeps a loaded profile routing while Convex settles: a refresh never swaps the screen', () => {
    expect(at('settling', done)).toBe('app');
    expect(at('settling', { displayName: 'Kate' })).toBe('terms');
    expect(at('settling', undefined)).toBe('loading');
  });

  it('lets Clerk, the sign-out and the receipt hold come before a refusal', () => {
    const refused = { convex: 'refused', profile: null, watch, now: NOW } as const;
    expect(resolveEntryRoute({ ...refused, isLoaded: false, isSignedIn: true })).toBe('loading');
    expect(resolveEntryRoute({ ...refused, isLoaded: true, isSignedIn: false })).toBe('auth');
    expect(
      resolveEntryRoute({ ...refused, isLoaded: true, isSignedIn: true, hold: 'receipt' }),
    ).toBe('receipt');
  });
});

describe('readConvexSignIn', () => {
  const read = (
    isLoading: boolean,
    isAuthenticated: boolean,
    isConnected = true,
    retried = true,
    drops = 0,
    afterTryAgain = false,
  ) => readConvexSignIn({ isLoading, isAuthenticated, isConnected, retried, drops, afterTryAgain });

  it('is confirmed whenever Convex says authenticated, refreshing or not', () => {
    expect(read(false, true)).toBe('confirmed');
    expect(read(false, true, false, false)).toBe('confirmed');
  });

  it('is settling while Convex hasn’t answered', () => {
    expect(read(true, false)).toBe('settling');
  });

  it('doesn’t believe a "no" heard with the socket down: that’s a token fetch failing offline', () => {
    expect(read(false, false, false)).toBe('settling');
  });

  it('calls a silence refused once the socket has dropped enough times, and not before', () => {
    expect(SILENT).toBe(4);
    expect(read(true, false, true, false, SILENT - 1)).toBe('settling');
    expect(read(true, false, true, false, SILENT)).toBe('refused');
    expect(read(true, false, false, false, SILENT + 3)).toBe('refused');
    // An answer ends it, however many drops came first.
    expect(read(false, true, true, false, SILENT + 3)).toBe('confirmed');
  });

  it('takes a single silent drop as a refusal after a pressed Try again', () => {
    expect(AFTER_TRY_AGAIN).toBe(1);
    expect(read(true, false, true, true, 0, true)).toBe('settling');
    expect(read(true, false, true, true, AFTER_TRY_AGAIN, true)).toBe('refused');
    // The first attempt and the quiet retry wait for the full count.
    expect(read(true, false, true, true, AFTER_TRY_AGAIN, false)).toBe('settling');
    expect(read(false, true, true, true, SILENT, true)).toBe('confirmed');
  });

  it('gives a first "no" its quiet retry before calling it refused', () => {
    expect(read(false, false, true, false)).toBe('settling');
    expect(read(false, false, true, true)).toBe('refused');
  });
});

describe('who sees what (§9.3)', () => {
  it('walks a new account through every step, in order', () => {
    const steps: EntryRoute[] = [
      route(null),
      route({ displayName: 'Kate', termsVersion: TERMS.version, welcomeStep: 'home' }),
      route({ ...done, welcomeStep: 'home' }),
      route({ ...done, welcomeStep: 'profile' }),
      route(done),
    ];
    expect(steps).toEqual(['account', 'questions', 'welcome', 'welcome', 'app']);
  });

  it('takes an existing account from before the merge through terms then questions, never welcome', () => {
    const before: EntryProfile = { displayName: 'Kate' };
    expect(route(before)).toBe('terms');
    expect(route({ ...before, termsVersion: TERMS.version })).toBe('questions');
    expect(route({ ...before, termsVersion: TERMS.version, knowBeforeYouGoAt: OPENED })).toBe(
      'app',
    );
  });
});

// ── properties ──────────────────────────────────────────────────────────────────────────────────

const instant = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2040, 0, 1) });
const profileArb: fc.Arbitrary<EntryProfile> = fc.record(
  {
    displayName: fc.constantFrom('Kate Donovan', DELETED_DISPLAY_NAME, ''),
    deletionRequestedAt: instant,
    termsVersion: fc.constantFrom(TERMS.version, '2025-01-01'),
    knowBeforeYouGoAt: instant,
    welcomeStep: fc.constantFrom('home' as const, 'profile' as const),
    status: fc.constantFrom(
      'active' as const,
      'suspended' as const,
      'banned' as const,
      'deleting' as const,
      'deleted' as const,
    ),
    suspendedUntil: instant,
  },
  { requiredKeys: [] },
);
const watchArb = fc.option(instant.map((openedAt) => ({ openedAt })));
const input = fc.record({
  isLoaded: fc.boolean(),
  isSignedIn: fc.constantFrom(true, false, undefined),
  profile: fc.oneof(fc.constant(undefined), fc.constant(null), profileArb),
  watch: fc.oneof(fc.constant(undefined), watchArb),
  hold: fc.constantFrom('receipt' as const, null),
  convex: fc.constantFrom<ConvexSignIn>('settling', 'confirmed', 'refused'),
  now: instant,
});

describe('resolveEntryRoute, properties', () => {
  it('never lets stale terms into the app unless a deletion is pending or the account can’t act', () => {
    fc.assert(
      fc.property(input, (i) => {
        const r = resolveEntryRoute(i);
        if (r !== 'app' || !i.profile) return true;
        return (
          i.profile.termsVersion === TERMS.version ||
          i.profile.deletionRequestedAt !== undefined ||
          !canActNow(i.profile, i.now)
        );
      }),
    );
  });

  it('with a correct clock, never shows the app to a lapsed suspension that owes consent', () => {
    // The clock agrees with the server: the suspension is over, so the
    // consent it owes comes first — never the app, which would let it act without consent.
    fc.assert(
      fc.property(input, fc.integer({ min: 0, max: 400 * 24 * 60 * 60 * 1000 }), (i, ago) => {
        if (!i.profile || i.profile.deletionRequestedAt !== undefined) return true;
        const profile: EntryProfile = {
          ...i.profile,
          status: 'suspended',
          suspendedUntil: i.now - ago,
        };
        const owes =
          profile.termsVersion !== TERMS.version ||
          knowBeforeYouGoDue(profile.knowBeforeYouGoAt, i.watch ?? null) !== null;
        if (!owes) return true;
        const r = resolveEntryRoute({
          ...i,
          isLoaded: true,
          isSignedIn: true,
          hold: null,
          watch: i.watch === undefined ? null : i.watch,
          profile,
        });
        return r !== 'app';
      }),
    );
  });

  it('never sends an account the profile gate refuses to a step it would be refused at', () => {
    fc.assert(
      fc.property(input, (i) => {
        const r = resolveEntryRoute(i);
        if (!i.profile || canActNow(i.profile, i.now)) return true;
        return r !== 'terms' && r !== 'questions' && r !== 'welcome' && r !== 'account';
      }),
    );
  });

  it('never sends a live, complete row to the Account step', () => {
    fc.assert(
      fc.property(input, (i) => {
        if (!i.profile || i.profile.displayName === DELETED_DISPLAY_NAME) return true;
        return resolveEntryRoute(i) !== 'account';
      }),
    );
  });

  it('is total and ordered: Clerk, then sign-in, then the hold, then Convex, then a deletion or the gate', () => {
    const routes = new Set<EntryRoute>([
      'loading',
      'auth',
      'receipt',
      'account',
      'terms',
      'questions',
      'welcome',
      'app',
      'signInFailed',
    ]);
    fc.assert(
      fc.property(input, (i) => {
        const r = resolveEntryRoute(i);
        if (!routes.has(r)) return false;
        if (!i.isLoaded) return r === 'loading';
        if (!i.isSignedIn) return r === 'auth';
        if (i.hold === 'receipt') return r === 'receipt';
        if (i.convex === 'refused') return r === 'signInFailed';
        if (i.profile?.deletionRequestedAt !== undefined) return r === 'app';
        if (i.profile && !canActNow(i.profile, i.now)) return r === 'app';
        return r !== 'auth' && r !== 'receipt';
      }),
    );
  });

  it('puts terms before the questions, and both before the welcome steps', () => {
    fc.assert(
      fc.property(input, (i) => {
        const r = resolveEntryRoute(i);
        const p = i.profile;
        if (r === 'questions') return p?.termsVersion === TERMS.version;
        if (r === 'welcome') {
          return p?.termsVersion === TERMS.version && p.welcomeStep !== undefined;
        }
        return true;
      }),
    );
  });

  it('only waits on the watch once it matters', () => {
    fc.assert(
      fc.property(input, (i) => {
        const r = resolveEntryRoute({ ...i, watch: undefined });
        if (r !== 'loading') return true;
        // Loading on an undefined watch only for a signed-in, unheld caller with a live, set-up row.
        return (
          !i.isLoaded ||
          i.profile === undefined ||
          (i.profile === null && i.convex !== 'confirmed') ||
          (i.isSignedIn === true &&
            i.hold === null &&
            i.profile !== null &&
            i.profile.deletionRequestedAt === undefined &&
            canActNow(i.profile, i.now) &&
            i.profile.displayName !== DELETED_DISPLAY_NAME)
        );
      }),
    );
  });
});

describe('the Convex sign-in, properties', () => {
  it('never sends a session Convex refused to the Account step, or anywhere past the hold', () => {
    fc.assert(
      fc.property(input, (i) => {
        if (i.convex !== 'refused') return true;
        const r = resolveEntryRoute(i);
        return ['loading', 'auth', 'receipt', 'signInFailed'].includes(r);
      }),
    );
  });

  it('reads a null profile as "no row" only from a session Convex confirmed', () => {
    fc.assert(
      fc.property(input, (i) => {
        const r = resolveEntryRoute({ ...i, profile: null });
        return r !== 'account' || i.convex === 'confirmed';
      }),
    );
  });

  it('never routes a loaded profile differently while Convex settles', () => {
    // A token refresh (or the quiet retry) must not swap a working screen for a hold.
    fc.assert(
      fc.property(input, profileArb, (i, profile) => {
        const settling = resolveEntryRoute({ ...i, profile, convex: 'settling' });
        const confirmed = resolveEntryRoute({ ...i, profile, convex: 'confirmed' });
        return settling === confirmed;
      }),
    );
  });

  it('only shows the failure on a spent "no" heard online, or on enough silent drops', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.nat(20),
        fc.boolean(),
        (l, a, c, t, drops, pressed) => {
          const read = readConvexSignIn({
            isLoading: l,
            isAuthenticated: a,
            isConnected: c,
            retried: t,
            drops,
            afterTryAgain: pressed,
          });
          const enough = pressed ? AFTER_TRY_AGAIN : SILENT;
          if (read === 'refused') return !a && (l ? drops >= enough : c && t);
          if (read === 'confirmed') return a;
          return !a;
        },
      ),
    );
  });

  it('never calls a socket that never opened, or opened once and stayed, refused while silent', () => {
    // Offline from the start, or a slow link with one connection: no drops, so the hold stays.
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (c, t, pressed) => {
        const offline = socketDropsSince(
          { connected: false, opens: 0 },
          { connected: false, opens: 0 },
        );
        const slow = socketDropsSince(
          { connected: false, opens: 0 },
          { connected: true, opens: 1 },
        );
        return [offline, slow].every(
          (drops) =>
            readConvexSignIn({
              isLoading: true,
              isAuthenticated: false,
              isConnected: c,
              retried: t,
              drops,
              afterTryAgain: pressed,
            }) === 'settling',
        );
      }),
    );
  });
});

describe('socketDropsSince', () => {
  it('counts the drops in the recorded refusal, from an open socket and from a closed one', () => {
    // An in-app sign-in: the socket was already up when the token went out.
    const up = { connected: true, opens: 1 };
    expect(socketDropsSince(up, up)).toBe(0);
    expect(socketDropsSince(up, { connected: false, opens: 1 })).toBe(1);
    expect(socketDropsSince(up, { connected: true, opens: 2 })).toBe(1);
    expect(socketDropsSince(up, { connected: false, opens: 4 })).toBe(4);
    // A fresh load: nothing open yet.
    const down = { connected: false, opens: 0 };
    expect(socketDropsSince(down, { connected: true, opens: 1 })).toBe(0);
    expect(socketDropsSince(down, { connected: false, opens: 4 })).toBe(4);
  });

  it('never goes below zero, and only grows as opens do', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.nat(50), fc.nat(50), (c0, c1, o0, more) => {
        const from = { connected: c0, opens: o0 };
        const to = { connected: c1, opens: o0 + more };
        const d = socketDropsSince(from, to);
        return d >= 0 && socketDropsSince(from, { connected: c1, opens: o0 + more + 1 }) >= d;
      }),
    );
  });
});

describe('entryRouteRecheckIn', () => {
  it('wakes a gate just past a suspension’s end, and for nothing else', () => {
    const until = NOW + 60_000;
    expect(entryRouteRecheckIn({ status: 'suspended', suspendedUntil: until }, NOW)).toBe(60_001);
    const suspended: EntryProfile = {
      displayName: 'Kate',
      status: 'suspended',
      suspendedUntil: until,
    };
    expect(resolveEntryRoute({ ...signedIn, now: until - 1, profile: suspended, watch })).toBe(
      'app',
    );
    expect(resolveEntryRoute({ ...signedIn, now: NOW + 60_001, profile: suspended, watch })).toBe(
      'terms',
    );
    // An open-ended suspension, a lapsed one, an active or banned account, no profile: nothing due.
    expect(entryRouteRecheckIn({ status: 'suspended' }, NOW)).toBeNull();
    expect(entryRouteRecheckIn({ status: 'suspended', suspendedUntil: NOW }, NOW)).toBeNull();
    expect(entryRouteRecheckIn({ status: 'active', suspendedUntil: until }, NOW)).toBeNull();
    expect(entryRouteRecheckIn({ status: 'banned' }, NOW)).toBeNull();
    expect(entryRouteRecheckIn(null, NOW)).toBeNull();
    expect(entryRouteRecheckIn(undefined, NOW)).toBeNull();
  });

  it('never asks a timer for more than it keeps', () => {
    const year = 365 * 24 * 60 * 60 * 1000;
    expect(entryRouteRecheckIn({ status: 'suspended', suspendedUntil: NOW + year }, NOW)).toBe(
      MAX_TIMER_DELAY_MS,
    );
  });
});
