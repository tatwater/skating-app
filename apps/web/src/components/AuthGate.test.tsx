import { DELETED_DISPLAY_NAME, KNOW_BEFORE_YOU_GO_EARLY_MS, TERMS } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: false } as {
    isLoaded: boolean;
    isSignedIn: boolean;
    userId?: string | null;
    sessionId?: string | null;
  },
  /** Clerk's own script has answered: until then it's the server's word. */
  clerkLoaded: true,
  profile: undefined as unknown,
  watch: null as unknown,
  pathname: '/',
  // The whole address (search and hash too); `null` is `pathname`'s.
  href: null as string | null,
  warmSkater: vi.fn(),
  // The path the router still draws (`resolvedLocation`); `null` is `pathname`'s.
  drawn: null as string | null,
  notFound: false,
  replace: vi.fn(),
  push: vi.fn(),
  // What Convex says about the sign-in (`lib/convexSignIn`, tested there against the real provider).
  convex: 'confirmed' as 'settling' | 'confirmed' | 'refused',
}));

vi.mock('@clerk/tanstack-react-start', () => ({
  useAuth: () => mocks.auth,
  useClerk: () => ({ loaded: mocks.clerkLoaded }),
}));
vi.mock('convex/react', () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined;
    return getFunctionName(ref) === 'consent:watchAnchor' ? mocks.watch : mocks.profile;
  },
}));
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { replace: mocks.replace, push: mocks.push } }),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({
      location: { pathname: mocks.pathname, href: mocks.href ?? mocks.pathname },
      resolvedLocation: { pathname: mocks.drawn ?? mocks.pathname },
      matches: [{ _notFound: mocks.notFound, pathname: mocks.drawn ?? mocks.pathname }],
    }),
}));
vi.mock('../lib/skaterChunks', () => ({ warmSkater: () => mocks.warmSkater() }));
vi.mock('../lib/sheetOwner', () => ({ useSheetOwnerBinding: vi.fn() }));
const signedOut = vi.hoisted(() => ({
  say: vi.fn(),
  sayStill: vi.fn(),
  drop: vi.fn(),
  dropStill: vi.fn(),
  // The session another tab said it was signing out.
  elsewhere: null as string | null,
}));
vi.mock('../lib/signedOutHere', async (original) => ({
  ...(await original<typeof import('../lib/signedOutHere')>()),
  saySignedOut: signedOut.say,
  sayStillSignedIn: signedOut.sayStill,
  dropSignedOut: signedOut.drop,
  dropStillSignedIn: signedOut.dropStill,
  leftInAnotherTab: (id: string | null) => id !== null && id === signedOut.elsewhere,
}));
vi.mock('../lib/convexSignIn', () => ({ useConvexSignIn: () => mocks.convex }));
vi.mock('./skater/SignInFailedScreen', () => ({
  SignInFailedScreen: () => <p>sign-in failed</p>,
}));
vi.mock('./skater/LeavingPage', () => ({
  LeavingPage: ({ why, children }: { why: string; children: ReactNode }) => (
    <div data-testid={`leaving-${why}`}>{children}</div>
  ),
  SignOutUnsure: () => <p>splash</p>,
}));
vi.mock('./AppShell', () => ({
  AppShell: ({ children }: { children: ReactNode }) => <div data-testid="shell">{children}</div>,
}));
vi.mock('./skater/OfflineBoundary', () => ({
  FirstLoadSplash: () => <p>splash</p>,
  // Kept visible in the tree: the hold has to sit *inside* it, or a returning load with no socket
  // holds on skeletons forever (`OfflineBoundary.test.tsx` owns the escalation itself).
  FirstLoadHold: ({ children }: { children: ReactNode }) => (
    <div data-testid="first-load-hold">{children}</div>
  ),
}));
vi.mock('./skater/BootScreen', () => ({
  BootScreen: ({ pathname }: { pathname: string }) => <p>{`boot ${pathname}`}</p>,
}));

import { BOOT_COOKIE, bootCookieString, readBootZoneFromCookie } from '../lib/boot';
import { finishReceipt, forgetEntry, holdForReceipt, recordReceipt } from '../lib/entryHold';
import { useEntryRoute } from '../lib/entryRouteContext';
import { noteSigningOut, RETURN_PATH_MAX_AGE_MS, takeSigningOut } from '../lib/returnPath';
import {
  notSignedOut,
  page,
  refuse,
  resetAfreshForTests,
  SETTLES_MS,
  signedInHere,
  startAfresh,
  startSigningOut,
} from '../lib/startAfresh';
import { AuthGate, usesOldShell } from './AuthGate';

/** A page that shows where the gate says the way in stands. */
function RouteProbe() {
  return <p>{`route ${useEntryRoute()}`}</p>;
}

/** The Ice Watch opened this season (the instant pinned, D243). */
const OPENED_AT = Date.UTC(2026, 10, 20, 12);
const WATCH = { season: 'winter-2026-27', label: 'Winter 2026–27', openedAt: OPENED_AT };

/** Through the way in: the current terms, this season's questions, no welcome step left. */
const PROVISIONED = {
  displayName: 'Skater',
  termsVersion: TERMS.version,
  knowBeforeYouGoAt: OPENED_AT - 1000,
};

/** jsdom keeps one document per file, and the gate writes a session cookie into it. */
function clearBootCookie() {
  // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
  document.cookie = `${BOOT_COOKIE}=; path=/; max-age=0`;
  // biome-ignore lint/suspicious/noDocumentCookie: as above, for Clerk's, which the gate reads
  document.cookie = '__client_uat=; path=/; max-age=0';
}

beforeEach(() => {
  mocks.auth = { isLoaded: true, isSignedIn: false };
  mocks.clerkLoaded = true;
  mocks.profile = undefined;
  mocks.watch = null;
  mocks.pathname = '/';
  mocks.href = null;
  mocks.warmSkater = vi.fn();
  sessionStorage.clear();
  resetAfreshForTests();
  mocks.drawn = null;
  mocks.notFound = false;
  mocks.replace = vi.fn();
  mocks.push = vi.fn();
  mocks.convex = 'confirmed';
  signedOut.say.mockClear();
  signedOut.sayStill.mockClear();
  signedOut.dropStill.mockClear();
  signedOut.drop.mockClear();
  signedOut.elsewhere = null;
  clearBootCookie();
  forgetEntry();
  takeSigningOut();
});

afterEach(() => {
  clearBootCookie();
  forgetEntry();
});

describe('AuthGate', () => {
  it('holds on the first-load splash while auth loads', () => {
    mocks.auth = { isLoaded: false, isSignedIn: false };
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('splash')).toBeInTheDocument();
    expect(screen.queryByText('page')).not.toBeInTheDocument();
  });

  it('sends a signed-out visitor to sign in, on the splash meanwhile', () => {
    mocks.pathname = '/lakes';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('splash')).toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('keeps the admin console in the old shell', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/admin/water/standing';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByTestId('shell')).toHaveTextContent('page');
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('renders an old /feed deep link bare, leaving the hop to /latest to its route', () => {
    // `routes/feed.tsx`'s `beforeLoad` redirects to `/latest` (pinned in `-latest.routes.test.tsx`);
    // the gate neither wraps it in the old shell nor redirects it itself.
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/feed';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['Explore', '/'],
    ['a lake', '/water/abc'],
    ['an unknown path (the 404)', '/lakes'],
  ])(
    "renders %s bare for a provisioned skater — the skater chrome is the page's own",
    (_, path) => {
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = PROVISIONED;
      mocks.pathname = path;
      render(<AuthGate>page</AuthGate>);
      expect(screen.getByText('page')).toBeInTheDocument();
      expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('leaves a 404 under an old-shell prefix to the 404’s own shell — one header, not two', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/admin/nope';
    mocks.notFound = true;
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
  });

  it('renders an auth page bare for a signed-out visitor', () => {
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  describe('a watch maker’s callback renders bare, so a return signed out still gets its toast', () => {
    it('signed out, with no redirect to sign in', () => {
      mocks.pathname = '/garmin/callback';
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('signed in without a profile, with no redirect to onboarding', () => {
      mocks.pathname = '/garmin/callback';
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = null;
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('but only for a maker: any other `/<x>/callback` is gated like any page', () => {
      mocks.pathname = '/nobody/callback';
      render(<AuthGate>callback</AuthGate>);
      expect(screen.queryByText('callback')).not.toBeInTheDocument();
    });
  });

  describe('the Google Photos callback renders bare in every auth state', () => {
    beforeEach(() => {
      mocks.pathname = '/google-photos/callback';
    });

    it('while auth loads', () => {
      mocks.auth = { isLoaded: false, isSignedIn: false };
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(screen.queryByText('splash')).not.toBeInTheDocument();
    });

    it('signed out, with no redirect to sign in', () => {
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('signed in without a profile, with no redirect to onboarding', () => {
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = null;
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('signed in with a session Convex refused, with no failure screen', () => {
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = null;
      mocks.convex = 'refused';
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(screen.queryByText('sign-in failed')).not.toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('signed in and provisioned, without the app shell', () => {
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = PROVISIONED;
      render(<AuthGate>callback</AuthGate>);
      expect(screen.getByText('callback')).toBeInTheDocument();
      expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    });
  });
});

/**
 * The hold is the splash only on a cold start; a browser session that has already reached the app
 * gets the page's shape instead, because a full-screen hold on every document load reads as a
 * restart. `lib/boot.ts` carries the knowledge across the load.
 */
describe('the hold while auth resolves', () => {
  it('is the splash on a cold start — nothing is known about where this lands', () => {
    mocks.auth = { isLoaded: false, isSignedIn: false };
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('splash')).toBeInTheDocument();
  });

  it('is the page’s shape once this session has reached the app, pathname and all', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
    document.cookie = bootCookieString('app');
    mocks.auth = { isLoaded: false, isSignedIn: false };
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('boot /water/abc')).toBeInTheDocument();
    expect(screen.queryByText('splash')).not.toBeInTheDocument();
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    // And it escalates like the splash does: a socket that never opens must reach the skater.
    expect(screen.getByTestId('first-load-hold')).toContainElement(
      screen.getByText('boot /water/abc'),
    );
  });

  it('holds on the shape mid-redirect too, not only while Clerk loads', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
    document.cookie = bootCookieString('app');
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in'; // provisioned: the gate is sending them home
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('boot /sign-in')).toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });

  it.each(['auth', 'account', 'terms', 'questions', 'welcome', 'receipt'] as const)(
    'stays the splash when the last zone was %s — only the app has a shape to draw',
    (zone) => {
      // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
      document.cookie = bootCookieString(zone);
      mocks.auth = { isLoaded: false, isSignedIn: false };
      mocks.pathname = '/water/abc';
      render(<AuthGate>page</AuthGate>);
      expect(screen.getByText('splash')).toBeInTheDocument();
    },
  );

  // An old page and the new console alike: neither is the skater shell, so neither gets its
  // skeletons — the narrowed old-shell predicate must not leak the console into the boot screen.
  it.each(['/admin/water/standing', '/admin'])(
    'stays the splash under the console (%s), which holds its own way',
    (path) => {
      // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
      document.cookie = bootCookieString('app');
      mocks.auth = { isLoaded: false, isSignedIn: false };
      mocks.pathname = path;
      render(<AuthGate>page</AuthGate>);
      expect(screen.getByText('splash')).toBeInTheDocument();
    },
  );

  it('is never drawn over the Google Photos callback, which renders bare in every state', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
    document.cookie = bootCookieString('app');
    mocks.auth = { isLoaded: false, isSignedIn: false };
    mocks.pathname = '/google-photos/callback';
    render(<AuthGate>callback</AuthGate>);
    expect(screen.getByText('callback')).toBeInTheDocument();
  });
});

describe('a sign-in Convex refused', () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
  });

  it.each([
    ['no profile (the anonymous answer)', null],
    ['a cached profile', PROVISIONED],
  ])('draws the failure screen at the path asked for, with %s', (_, profile) => {
    mocks.profile = profile;
    mocks.convex = 'refused';
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('sign-in failed')).toBeInTheDocument();
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['/privacy', '/support', '/delete-account'])(
    'leaves %s readable: someone stuck there needs it most',
    (path) => {
      mocks.profile = null;
      mocks.convex = 'refused';
      mocks.pathname = path;
      render(<AuthGate>page</AuthGate>);
      expect(screen.getByText('page')).toBeInTheDocument();
      expect(screen.queryByText('sign-in failed')).not.toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('never offers to create an account while Convex is still settling the session', () => {
    // A null profile before Convex has confirmed is the anonymous answer, not "no row".
    mocks.profile = null;
    mocks.convex = 'settling';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('splash')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('sends a confirmed session with no row to the Account step', () => {
    mocks.profile = null;
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/onboarding');
  });

  it('keeps a loaded page on screen while Convex re-settles the session', () => {
    mocks.profile = PROVISIONED;
    mocks.pathname = '/water/abc';
    const view = render(<AuthGate>page</AuthGate>);
    mocks.convex = 'settling';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('lands on the page asked for once a retry works', () => {
    mocks.profile = null;
    mocks.convex = 'refused';
    mocks.pathname = '/water/abc';
    const view = render(<AuthGate>page</AuthGate>);
    mocks.convex = 'confirmed';
    mocks.profile = PROVISIONED;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('writes no boot cookie: the next load holds as this session last settled', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
    document.cookie = bootCookieString('app');
    mocks.profile = null;
    mocks.convex = 'refused';
    render(<AuthGate>page</AuthGate>);
    expect(readBootZoneFromCookie(document.cookie)).toBe('app');
  });

  it('lets a held receipt keep its screen over a refusal', () => {
    mocks.profile = PROVISIONED;
    mocks.convex = 'refused';
    mocks.pathname = '/terms';
    holdForReceipt();
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.queryByText('sign-in failed')).not.toBeInTheDocument();
  });

  it('sends a sign-out to sign in, whatever Convex last said', () => {
    mocks.auth = { isLoaded: true, isSignedIn: false };
    mocks.convex = 'refused';
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/sign-in');
  });
});

describe('the boot cookie the gate writes', () => {
  it('records the app once a provisioned skater is through', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    render(<AuthGate>page</AuthGate>);
    expect(readBootZoneFromCookie(document.cookie)).toBe('app');
  });

  it.each([
    ['signed out', { isLoaded: true, isSignedIn: false }, undefined, 'auth'],
    ['with no profile row', { isLoaded: true, isSignedIn: true }, null, 'account'],
  ])('records %s', (_, auth, profile, zone) => {
    mocks.auth = auth;
    mocks.profile = profile;
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(readBootZoneFromCookie(document.cookie)).toBe(zone);
  });

  it('writes nothing while the answer is still loading', () => {
    mocks.auth = { isLoaded: false, isSignedIn: false };
    render(<AuthGate>page</AuthGate>);
    expect(readBootZoneFromCookie(document.cookie)).toBeNull();
  });

  it('overwrites a stale app, so signing out stops drawing the skater shell', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads and writes document.cookie
    document.cookie = bootCookieString('app');
    mocks.auth = { isLoaded: true, isSignedIn: false };
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(readBootZoneFromCookie(document.cookie)).toBe('auth');
  });
});

/**
 * The way in (B03 §9.3): the gate reads the profile, the Ice Watch and the receipt hold through
 * core's `resolveEntryRoute`, and sends each state to its one path.
 */
describe('the way in', () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
  });

  it('sends a new account (no profile row) to the Account step', () => {
    mocks.profile = null;
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/onboarding');
  });

  it('sends a canceled deletion’s emptied row to the Account step', () => {
    mocks.profile = { ...PROVISIONED, displayName: DELETED_DISPLAY_NAME };
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/onboarding');
  });

  it('sends an account under the old acknowledgment to the terms', () => {
    mocks.profile = { displayName: 'Skater' };
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/terms');
  });

  it('sends an account on an older terms version to the terms', () => {
    mocks.profile = { ...PROVISIONED, termsVersion: '2020-01-01' };
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/terms');
  });

  it('sends a never-answered account to the questions, even before any season opens', () => {
    mocks.profile = { ...PROVISIONED, knowBeforeYouGoAt: undefined };
    mocks.watch = null;
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/know-before-you-go');
  });

  it('sends last season’s answers to the questions once the watch opens a new one', () => {
    mocks.profile = {
      ...PROVISIONED,
      knowBeforeYouGoAt: OPENED_AT - KNOW_BEFORE_YOU_GO_EARLY_MS - 1,
    };
    mocks.watch = WATCH;
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/know-before-you-go');
  });

  it('counts answers from the 30 days before the opening toward it', () => {
    mocks.profile = { ...PROVISIONED, knowBeforeYouGoAt: OPENED_AT - KNOW_BEFORE_YOU_GO_EARLY_MS };
    mocks.watch = WATCH;
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('sends a welcome step still ahead to /welcome', () => {
    mocks.profile = { ...PROVISIONED, welcomeStep: 'profile' };
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/welcome');
  });

  it('lets a pending deletion into the app before any consent check', () => {
    mocks.profile = { displayName: DELETED_DISPLAY_NAME, deletionRequestedAt: OPENED_AT };
    mocks.pathname = '/settings/data';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('lets an account the server refuses right now into the app, where its support screen is', () => {
    // Banned, or suspended with stale terms: the acceptance would refuse it, so the terms would trap
    // it with nothing to do. Neither leaves for a consent step.
    mocks.pathname = '/settings/data';
    for (const profile of [
      { displayName: 'Skater', status: 'banned' },
      { displayName: 'Skater', status: 'suspended', suspendedUntil: Date.UTC(2099, 0, 1) },
      { displayName: 'Skater', status: 'suspended' },
    ]) {
      mocks.profile = profile;
      const { unmount } = render(<AuthGate>page</AuthGate>);
      expect(screen.getByText('page')).toBeInTheDocument();
      unmount();
    }
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('sends a lapsed suspension through the terms again', () => {
    mocks.profile = {
      displayName: 'Skater',
      status: 'suspended',
      suspendedUntil: Date.UTC(2000, 0, 1),
    };
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/terms');
  });

  it('holds on the splash while the watch is still loading, past the profile’s own rows', () => {
    mocks.profile = PROVISIONED;
    mocks.watch = undefined;
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('splash')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('never asks a signed-out visitor’s browser for the watch', () => {
    mocks.auth = { isLoaded: true, isSignedIn: false };
    mocks.watch = undefined; // would hold forever if it were asked
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
  });
});

/**
 * The receipt hold: *Record acceptance* changes the profile at once, which would route past the
 * receipt. The hold keeps the gate where it is until the receipt's own button lets go.
 */
describe('the receipt hold', () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
  });

  it('keeps a new account on the Terms step though the profile now says questions are due', () => {
    holdForReceipt();
    recordReceipt();
    mocks.profile = { ...PROVISIONED, knowBeforeYouGoAt: undefined, welcomeStep: 'home' };
    mocks.pathname = '/onboarding';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('holds while the acceptance is still on its way, so its writes can’t win the race', () => {
    holdForReceipt();
    mocks.profile = PROVISIONED; // through, as the profile reads the moment the write lands
    mocks.pathname = '/terms';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('holds even while the profile query is reloading', () => {
    holdForReceipt();
    mocks.profile = undefined;
    mocks.pathname = '/terms';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('sends a skater with nothing due home when the receipt’s button is pressed', () => {
    holdForReceipt();
    recordReceipt();
    mocks.profile = PROVISIONED;
    mocks.pathname = '/terms';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).not.toHaveBeenCalled();
    act(() => finishReceipt(false));
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });

  it('lets go when the receipt’s button is pressed, and the route takes over', () => {
    holdForReceipt();
    recordReceipt();
    mocks.profile = { ...PROVISIONED, knowBeforeYouGoAt: undefined };
    mocks.pathname = '/terms';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).not.toHaveBeenCalled();
    act(() => finishReceipt(true));
    expect(mocks.replace).toHaveBeenCalledWith('/know-before-you-go');
  });

  it('holds while the router still draws the page being left, and sends nowhere more', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = { ...PROVISIONED, knowBeforeYouGoAt: undefined };
    mocks.pathname = '/know-before-you-go';
    mocks.drawn = '/onboarding';
    const { rerender } = render(<AuthGate>page</AuthGate>);
    expect(screen.queryByText('page')).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.drawn = '/know-before-you-go';
    rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('is ignored once signed out', () => {
    holdForReceipt();
    mocks.auth = { isLoaded: true, isSignedIn: false };
    mocks.pathname = '/onboarding';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/sign-in');
  });

  it('records the receipt as its own zone, never the app’s shape', () => {
    holdForReceipt();
    mocks.pathname = '/terms';
    mocks.profile = PROVISIONED;
    render(<AuthGate>page</AuthGate>);
    expect(readBootZoneFromCookie(document.cookie)).toBe('receipt');
  });
});

/** The public pages (B07): the home page, the terms, the notice, support and deleting an account. */
describe('the public pages', () => {
  const stage = () => document.querySelector('[data-slot="signed-out-stage"]');
  const gate = () => (
    <AuthGate>
      <RouteProbe />
    </AuthGate>
  );

  it('lets a signed-out visitor stay at / (the home page’s path), with no trip to sign in', () => {
    render(
      <AuthGate>
        <RouteProbe />
      </AuthGate>,
    );
    expect(screen.getByText('route auth')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['/terms', '/about', '/privacy', '/support', '/delete-account'])(
    'lets a signed-out visitor read %s',
    (path) => {
      mocks.pathname = path;
      render(
        <AuthGate>
          <RouteProbe />
        </AuthGate>,
      );
      expect(screen.getByText('route auth')).toBeInTheDocument();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it.each(['/privacy', '/support', '/delete-account'])(
    'draws %s, not the hold, while the session is still loading',
    (path) => {
      mocks.auth = { isLoaded: false, isSignedIn: false };
      mocks.pathname = path;
      render(
        <AuthGate>
          <RouteProbe />
        </AuthGate>,
      );
      expect(screen.getByText('route loading')).toBeInTheDocument();
      expect(screen.queryByText('splash')).not.toBeInTheDocument();
    },
  );

  it('holds a likely visitor’s home page on the stage’s ground: no words, no splash, no guess', () => {
    mocks.auth = { isLoaded: false, isSignedIn: false };
    const { rerender } = render(gate());
    expect(stage()).toHaveAttribute('data-state', 'home');
    expect(screen.queryByText(/route/)).not.toBeInTheDocument();
    expect(screen.queryByText('splash')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    // A socket that never opens still ends in the offline screen, over the ground.
    expect(screen.getByTestId('first-load-hold')).toBeInTheDocument();
    // Clerk answers: the words arrive on the same stage, its picture kept.
    const ground = stage();
    mocks.auth = { isLoaded: true, isSignedIn: false };
    rerender(gate());
    expect(screen.getByText('route auth')).toBeInTheDocument();
    expect(stage()).toBe(ground);
    expect(screen.queryByTestId('first-load-hold')).toBeNull();
  });

  it.each([
    ['the zone it settled in last', bootCookieString('app'), 'boot /'],
    ['Clerk’s own cookie', '__client_uat=1765000000; path=/', 'splash'],
  ])('holds a likely signed-in skater at / exactly as before, told by %s', (_, cookie, hold) => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads document.cookie
    document.cookie = cookie;
    mocks.auth = { isLoaded: false, isSignedIn: false };
    render(gate());
    expect(screen.getByText(hold)).toBeInTheDocument();
    expect(stage()).toBeNull();
    expect(document.querySelector('picture')).toBeNull();
  });

  it('drops the ground the moment Clerk says someone is signed in after all', () => {
    mocks.auth = { isLoaded: false, isSignedIn: false };
    const { rerender } = render(gate());
    expect(stage()).not.toBeNull();
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = undefined;
    rerender(gate());
    expect(stage()).toBeNull();
    expect(screen.getByText('splash')).toBeInTheDocument();
  });

  it.each([
    ['the Account step', null, '/privacy'],
    ['the Terms step', { ...PROVISIONED, termsVersion: undefined }, '/support'],
    ['the questions', { ...PROVISIONED, knowBeforeYouGoAt: undefined }, '/delete-account'],
  ])('lets someone on %s open %s without losing their place', (_, profile, path) => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = profile;
    mocks.pathname = path;
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('lets a skater through read /terms in place, the reading and not the step', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/terms';
    render(
      <AuthGate>
        <RouteProbe />
      </AuthGate>,
    );
    expect(screen.getByText('route app')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('sends a skater on once the Terms step is through, and holds while it is still drawn', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = { ...PROVISIONED, termsVersion: undefined };
    mocks.pathname = '/terms';
    const { rerender } = render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
    // Accepted (here, or in another tab): through, still at /terms — the step, not the reading.
    mocks.profile = PROVISIONED;
    rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/');
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    // On the way out, the step is still drawn: held, and nothing pushed again.
    mocks.replace.mockClear();
    mocks.pathname = '/';
    mocks.drawn = '/terms';
    rerender(<AuthGate>page</AuthGate>);
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.drawn = null;
    rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    // And a later visit to /terms is the reading.
    mocks.pathname = '/terms';
    rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['/', 'home'],
    ['/sign-in', 'auth'],
    ['/sign-up', 'auth'],
    ['/privacy', 'reading'],
    ['/about', 'reading'],
  ])('stands a visitor’s %s on the stage, at %s', (path, state) => {
    mocks.pathname = path;
    render(gate());
    expect(stage()).toHaveAttribute('data-state', state);
    expect(stage()).toContainElement(screen.getByText('route auth'));
  });

  it('keeps one stage from page to page, and hands its links to the router', () => {
    const { rerender } = render(gate());
    const first = stage();
    fireEvent.click(screen.getAllByRole('link', { name: 'Support' })[0] as HTMLElement);
    expect(mocks.push).toHaveBeenCalledWith('/support');
    mocks.pathname = '/support';
    // The router still draws home until the page has loaded: the camera waits with it.
    mocks.drawn = '/';
    rerender(gate());
    expect(stage()).toHaveAttribute('data-state', 'home');
    mocks.drawn = null;
    rerender(gate());
    expect(stage()).toBe(first);
    expect(stage()).toHaveAttribute('data-state', 'reading');
  });

  it.each(['/', '/water/abc', '/about', '/latest', '/admin/machinery'])(
    'draws a signed-in %s with no stage around it, and no picture asked for',
    (path) => {
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = PROVISIONED;
      mocks.pathname = path;
      const { container } = render(<AuthGate>page</AuthGate>);
      expect(stage()).toBeNull();
      expect(document.querySelector('picture')).toBeNull();
      expect(container.innerHTML).toBe('page');
    },
  );

  it.each(['/privacy', '/support', '/delete-account', '/terms'])(
    'shows someone signed in the same stage at %s, with the way back to the map',
    (path) => {
      mocks.auth = { isLoaded: true, isSignedIn: true };
      mocks.profile = PROVISIONED;
      mocks.pathname = path;
      render(gate());
      expect(stage()).toHaveAttribute('data-state', 'reading');
      expect(screen.getByRole('link', { name: 'Open the map' })).toHaveAttribute('href', '/');
      expect(screen.queryByRole('link', { name: 'Sign in' })).toBeNull();
    },
  );

  it('leaves the Terms step on the way in as it was, off the stage', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = { ...PROVISIONED, termsVersion: undefined };
    mocks.pathname = '/terms';
    render(gate());
    expect(screen.getByText('route terms')).toBeInTheDocument();
    expect(stage()).toBeNull();
  });

  it('puts no stage around the page being left for an open one while the session settles again', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.watch = undefined;
    mocks.pathname = '/privacy';
    mocks.drawn = '/water/abc';
    render(gate());
    expect(screen.getByText('route loading')).toBeInTheDocument();
    expect(stage()).toBeNull();
  });

  describe('pressing for another page before the session has loaded', () => {
    const pressed = (from: string, to: string) => {
      mocks.auth = { isLoaded: false, isSignedIn: false };
      mocks.pathname = from;
      const view = render(gate());
      const before = stage();
      // The address has moved; the router still draws the page being left.
      mocks.pathname = to;
      mocks.drawn = from;
      view.rerender(gate());
      return { ...view, before };
    };
    const cookies = (cookie: string) => {
      // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API; the gate reads document.cookie
      document.cookie = cookie;
    };

    it.each([
      ['/', '/privacy', 'home'],
      ['/', '/support', 'home'],
      ['/about', '/support', 'reading'],
      ['/terms', '/privacy', 'reading'],
      ['/sign-in', '/privacy', 'auth'],
    ])(
      'keeps a likely visitor’s ground from %s to %s, never the app’s own shell',
      (from, to, state) => {
        const { rerender, before } = pressed(from, to);
        expect(before).not.toBeNull();
        expect(stage()).toBe(before);
        expect(stage()).toHaveAttribute('data-state', state);
        // What the route draws there is the app's loading shell: nobody on the stage is shown it.
        expect(screen.queryByText(/route/)).toBeNull();
        expect(screen.getByTestId('first-load-hold')).toBeInTheDocument();
        mocks.drawn = null;
        rerender(gate());
        expect(stage()).toBe(before);
        expect(stage()).toContainElement(screen.getByText('route loading'));
      },
    );

    it.each([
      ['/privacy', '/'],
      ['/privacy', '/terms'],
      ['/support', '/about'],
      ['/delete-account', '/sign-in'],
    ])('keeps the words of %s until %s is ready', (from, to) => {
      const { before } = pressed(from, to);
      expect(stage()).toBe(before);
      expect(stage()).toHaveAttribute('data-state', 'reading');
      expect(stage()).toContainElement(screen.getByText('route loading'));
      expect(screen.queryByTestId('first-load-hold')).toBeNull();
    });

    it.each([
      ['the zone it settled in last', bootCookieString('app'), 'boot /'],
      ['Clerk’s own cookie', '__client_uat=1765000000; path=/', 'splash'],
    ])('holds someone likely signed in as before, told by %s', (_, cookie, hold) => {
      cookies(cookie);
      const { unmount } = pressed('/privacy', '/');
      expect(screen.getByText(hold)).toBeInTheDocument();
      expect(stage()).toBeNull();
      unmount();
      mocks.drawn = null;
      pressed('/', '/privacy');
      expect(screen.getByText('route loading')).toBeInTheDocument();
      expect(stage()).toBeNull();
    });
  });

  it('leaves a 404 to its own page', () => {
    mocks.pathname = '/support';
    mocks.notFound = true;
    render(<AuthGate>page</AuthGate>);
    expect(stage()).toBeNull();
  });

  it('never holds a visitor leaving the terms to read', () => {
    mocks.pathname = '/privacy';
    mocks.drawn = '/terms';
    render(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(screen.queryByText('splash')).not.toBeInTheDocument();
  });
});

describe('a signed-out deep link', () => {
  it('goes to sign in, and comes back to the page once through', () => {
    mocks.pathname = '/report/rep1';
    mocks.href = '/report/rep1?from=email#comments';
    const { unmount } = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
    unmount();

    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    mocks.href = null;
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/report/rep1?from=email#comments');
  });

  it('comes back once only: the next trip home is home', () => {
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>).unmount();
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>).unmount();
    expect(mocks.replace).toHaveBeenLastCalledWith('/water/abc');
    mocks.pathname = '/sign-up';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });

  it('never comes back to a page the app only sends home again (an old /reack bookmark)', () => {
    mocks.pathname = '/reack';
    render(<AuthGate>page</AuthGate>).unmount();
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });

  it('comes back after a sign-in that ends in a full page load at home', () => {
    mocks.pathname = '/report/rep1';
    render(<AuthGate>page</AuthGate>).unmount();
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/';
    const { rerender } = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/report/rep1');
    // Once per load: home again later is home.
    mocks.replace.mockClear();
    rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('sends a skater who came in from the home page to the map', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });

  it('keeps the page through the way in, not only through sign-in', () => {
    mocks.pathname = '/water/abc';
    render(<AuthGate>page</AuthGate>).unmount();
    // A new account: the Account step first, and the page is still waiting at the end.
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = null;
    mocks.pathname = '/sign-up';
    render(<AuthGate>page</AuthGate>).unmount();
    expect(mocks.replace).toHaveBeenLastCalledWith('/onboarding');
    mocks.profile = PROVISIONED;
    mocks.pathname = '/onboarding';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/water/abc');
  });
});

describe('a signed-in skater sent to a step', () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.watch = WATCH;
  });

  it.each([
    ['new terms', { ...PROVISIONED, termsVersion: 'older' }, '/terms'],
    [
      'the season’s questions',
      { ...PROVISIONED, knowBeforeYouGoAt: undefined },
      '/know-before-you-go',
    ],
  ])('lands on the page they came for after %s', (_, profile, step) => {
    mocks.profile = profile;
    mocks.pathname = '/report/rep1';
    mocks.href = '/report/rep1?from=email#comments';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith(step);
    // Through the last step, still at its path: on to the page, not the map.
    mocks.pathname = step;
    mocks.href = null;
    view.rerender(<AuthGate>page</AuthGate>);
    mocks.profile = PROVISIONED;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/report/rep1?from=email#comments');
  });

  it('keeps the page through both steps, terms then questions', () => {
    mocks.profile = { ...PROVISIONED, termsVersion: 'older', knowBeforeYouGoAt: undefined };
    mocks.pathname = '/water/abc';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/terms');
    mocks.pathname = '/terms';
    view.rerender(<AuthGate>page</AuthGate>);
    mocks.profile = { ...PROVISIONED, knowBeforeYouGoAt: undefined };
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/know-before-you-go');
    mocks.pathname = '/know-before-you-go';
    view.rerender(<AuthGate>page</AuthGate>);
    mocks.profile = PROVISIONED;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/water/abc');
  });

  it('keeps the page for the same person when the session ends elsewhere, and no one else', () => {
    mocks.profile = { ...PROVISIONED, termsVersion: 'older' };
    mocks.pathname = '/report/rep1';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/terms');
    // Clerk reports the session gone (another tab signed out); this tab sits at the terms.
    mocks.pathname = '/terms';
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
    mocks.profile = undefined;
    view.rerender(<AuthGate>page</AuthGate>);
    // The same person signs back in here: on to the page they were going to.
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/report/rep1');
  });

  it('forgets the page when the tab changes hands with no gap between', () => {
    mocks.profile = { ...PROVISIONED, termsVersion: 'older' };
    mocks.pathname = '/report/rep1';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/terms');
    mocks.pathname = '/terms';
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_b' };
    mocks.profile = PROVISIONED;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });

  it('gives someone else signing in after a session ended the map', () => {
    mocks.profile = { ...PROVISIONED, termsVersion: 'older' };
    mocks.pathname = '/report/rep1';
    const view = render(<AuthGate>page</AuthGate>);
    mocks.pathname = '/terms';
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
    mocks.profile = undefined;
    view.rerender(<AuthGate>page</AuthGate>);
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_b' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });

  it('never hands the page to someone else in a later load of the tab', () => {
    mocks.profile = { ...PROVISIONED, termsVersion: 'older' };
    mocks.pathname = '/report/rep1';
    render(<AuthGate>page</AuthGate>).unmount();
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_b' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });

  it('never remembers the page a skater was on when they pressed Sign out here', () => {
    mocks.profile = PROVISIONED;
    mocks.pathname = '/settings';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).not.toHaveBeenCalled();
    // Settings' Sign out (`useSignOut`), then Clerk reports the session gone.
    noteSigningOut();
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
    mocks.profile = undefined;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
    // Even the same person, signing back in, starts at the map: they were leaving.
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });
});

describe('a session that runs out', () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.profile = PROVISIONED;
  });

  /** The session runs out on the page this tab is at; the gate sends it to sign in. */
  function runOut(view: ReturnType<typeof render>) {
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
    mocks.profile = undefined;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
  }

  it('brings a console tab back to its page, search and hash, once its owner signs in', () => {
    mocks.pathname = '/admin/inbox';
    mocks.href = '/admin/inbox?lane=reports#item-7';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).not.toHaveBeenCalled();
    runOut(view);
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    mocks.href = null;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/inbox?lane=reports#item-7');
  });

  it('brings it back hours later, and after the tab reloads at sign-in', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      mocks.pathname = '/admin/people/p1';
      const view = render(<AuthGate>page</AuthGate>);
      runOut(view);
      view.unmount();
      vi.setSystemTime(Date.now() + 6 * RETURN_PATH_MAX_AGE_MS);
      // A fresh load of the tab, which sits at sign-in; its owner signs in there.
      mocks.pathname = '/sign-in';
      mocks.auth = { isLoaded: true, isSignedIn: false, userId: null };
      const reload = render(<AuthGate>page</AuthGate>);
      mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
      mocks.profile = PROVISIONED;
      reload.rerender(<AuthGate>page</AuthGate>);
      expect(mocks.replace).toHaveBeenLastCalledWith('/admin/people/p1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('brings a skater page back too', () => {
    mocks.pathname = '/water/abc';
    mocks.href = '/water/abc?tab=hazards';
    const view = render(<AuthGate>page</AuthGate>);
    runOut(view);
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    mocks.href = null;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/water/abc?tab=hazards');
  });

  it('gives someone else who signs in at the tab the map', () => {
    mocks.pathname = '/admin/inbox';
    const view = render(<AuthGate>page</AuthGate>);
    runOut(view);
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_b' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/');
  });
});

describe('a session nobody here ended', () => {
  const signIn = (sessionId = 'sess_1') => {
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a', sessionId };
    mocks.profile = PROVISIONED;
  };
  const end = () => {
    mocks.auth = { isLoaded: true, isSignedIn: false, userId: null, sessionId: null };
    mocks.profile = undefined;
  };

  it('leaves the page for sign-in and says so once', () => {
    signIn();
    mocks.pathname = '/lakes';
    const view = render(<AuthGate>page</AuthGate>);
    expect(signedOut.say).not.toHaveBeenCalled();
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
    mocks.pathname = '/sign-in';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledTimes(1);
  });

  it('leaves the map too, though its path is the public home page', () => {
    signIn();
    const view = render(<AuthGate>page</AuthGate>);
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/sign-in');
    // Held, not turned into the home page, until sign-in is drawn.
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    mocks.pathname = '/sign-in';
    mocks.drawn = '/';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    mocks.drawn = null;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    // And the home page is theirs to visit after.
    mocks.pathname = '/';
    view.rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalledTimes(1);
  });

  it('stays on a page anyone may read, with the toast', () => {
    signIn();
    mocks.pathname = '/about';
    const view = render(<AuthGate>page</AuthGate>);
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).toHaveBeenCalledTimes(1);
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('is silent for a Sign out pressed here, or in another tab of this browser', () => {
    signIn();
    const view = render(<AuthGate>page</AuthGate>);
    noteSigningOut();
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).not.toHaveBeenCalled();
    signIn('sess_2');
    view.rerender(<AuthGate>page</AuthGate>);
    signedOut.elsewhere = 'sess_2';
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('goes by the session that ended, not the one the tab began with', () => {
    signIn('sess_1');
    const view = render(<AuthGate>page</AuthGate>);
    // The same person on a new session, with no moment signed out between.
    signIn('sess_2');
    view.rerender(<AuthGate>page</AuthGate>);
    signedOut.elsewhere = 'sess_1';
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).toHaveBeenCalledTimes(1);
  });

  it('is told on the next load when it ended with no tab open', () => {
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API
    document.cookie = bootCookieString('app');
    mocks.auth = { isLoaded: false, isSignedIn: false };
    const view = render(<AuthGate>page</AuthGate>);
    expect(signedOut.say).not.toHaveBeenCalled();
    end();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.say).toHaveBeenCalledTimes(1);
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith('/sign-in');
    // The load after that one is an ordinary signed-out one.
    view.unmount();
    render(<AuthGate>page</AuthGate>);
    expect(signedOut.say).toHaveBeenCalledTimes(1);
  });

  it('says nothing to a first visit, or on a callback page with words of its own', () => {
    end();
    render(<AuthGate>page</AuthGate>).unmount();
    // biome-ignore lint/suspicious/noDocumentCookie: jsdom has no Cookie Store API
    document.cookie = bootCookieString('app');
    mocks.pathname = '/garmin/callback';
    render(<AuthGate>page</AuthGate>);
    expect(signedOut.say).not.toHaveBeenCalled();
  });

  it('takes the words away once someone signs in', () => {
    end();
    const view = render(<AuthGate>page</AuthGate>);
    expect(signedOut.drop).not.toHaveBeenCalled();
    signIn();
    view.rerender(<AuthGate>page</AuthGate>);
    expect(signedOut.drop).toHaveBeenCalled();
  });
});

describe('whoever was signed in leaves, and the page starts afresh', () => {
  const reload = vi.spyOn(page, 'reload').mockImplementation(() => {});
  /** Where the address had been put by the time it loaded again. */
  const loaded = async () => {
    await act(async () => void (await new Promise((done) => setTimeout(done, SETTLES_MS + 20))));
    return reload.mock.calls.length;
  };
  const is = (userId: string | null) => {
    mocks.auth = { isLoaded: true, isSignedIn: userId !== null, userId, sessionId: userId };
    mocks.profile = userId === null ? undefined : PROVISIONED;
  };
  /** On a page that Convex has had her sign-in for (`lib/convexSignIn`, stood in for here). */
  const open = (pathname: string) => {
    is('user_a');
    mocks.pathname = pathname;
    const view = render(<AuthGate>page</AuthGate>);
    signedInHere('user_a');
    return { ...view, again: () => view.rerender(<AuthGate>page</AuthGate>) };
  };
  beforeEach(() => void reload.mockClear());

  it.each([
    ['/lakes', '/sign-in'],
    ['/', '/sign-in'],
    ['/admin/queue', '/sign-in'],
    ['/about', null],
  ])(
    'her session ends elsewhere at %s: the address is put right first, and the next page says so',
    async (from, to) => {
      const view = open(from);
      let putAt: string | null = null;
      mocks.replace.mockImplementation((where: string) => {
        expect(reload).not.toHaveBeenCalled();
        putAt = where;
      });
      is(null);
      view.again();
      // Nothing of hers is drawn from that moment, the pages anybody may read included.
      expect(screen.queryByText('page')).not.toBeInTheDocument();
      expect(screen.getByTestId(/^leaving/)).toBeInTheDocument();
      expect(await loaded()).toBe(1);
      expect(putAt).toBe(to);
      // The page after it.
      view.unmount();
      resetAfreshForTests();
      signedOut.say.mockClear();
      mocks.pathname = to ?? from;
      render(<AuthGate>page</AuthGate>).unmount();
      expect(signedOut.say).toHaveBeenCalledOnce();
      render(<AuthGate>page</AuthGate>);
      expect(signedOut.say).toHaveBeenCalledOnce();
      expect(screen.getByText('page')).toBeInTheDocument();
      expect(await loaded()).toBe(1);
    },
  );

  it.each(['/lakes', '/admin/queue', '/about'])(
    'somebody else is signed in from another tab at %s: it stays there, and says nothing',
    async (at) => {
      const view = open(at);
      is('user_b');
      view.again();
      expect(screen.queryByText('page')).not.toBeInTheDocument();
      expect(await loaded()).toBe(1);
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(signedOut.say).not.toHaveBeenCalled();
    },
  );

  it('she signs out: it holds until Clerk is done, and loads at home, where Clerk went', async () => {
    const view = open('/settings');
    noteSigningOut();
    act(() => startSigningOut('user_a'));
    expect(screen.getByTestId('leaving-signingOut')).toBeInTheDocument();
    mocks.auth = { isLoaded: false, isSignedIn: false };
    view.again();
    expect(await loaded()).toBe(0);
    mocks.pathname = '/';
    is(null);
    view.again();
    act(() => startAfresh());
    expect(await loaded()).toBe(1);
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(signedOut.say).not.toHaveBeenCalled();
  });

  it.each([
    ['the same session is still going: she’s told, once', 'user_a', 'user_a', 1],
    ['it worked, and she signed in again', 'user_a', 'sess_new', 0],
    ['it worked, and he signed in', 'user_b', 'user_b', 0],
    ['it worked, and nobody is there', null, null, 0],
  ])('the page after a Sign out: %s', async (_, userId, sessionId, times) => {
    const view = open('/settings');
    act(() => startSigningOut('user_a', 'user_a'));
    is(null);
    mocks.pathname = '/';
    view.again();
    expect(screen.getByTestId('leaving-signedOut')).toBeInTheDocument();
    expect(await loaded()).toBe(1);
    expect(signedOut.sayStill).not.toHaveBeenCalled();
    view.unmount();
    resetAfreshForTests();
    signedOut.say.mockClear();
    // Before Clerk has looked, it's the server's word, which can be a moment old either way.
    mocks.clerkLoaded = false;
    const next = render(<AuthGate>page</AuthGate>);
    for (const was of [null, 'user_a']) {
      is(was);
      next.rerender(<AuthGate>page</AuthGate>);
      expect(signedOut.sayStill).not.toHaveBeenCalled();
      // And neither home is drawn on it.
      expect(screen.queryByText('page')).toBeNull();
      expect(screen.getByText('splash')).toBeInTheDocument();
    }
    mocks.clerkLoaded = true;
    is(userId);
    mocks.auth = { ...mocks.auth, sessionId };
    next.rerender(<AuthGate>page</AuthGate>);
    expect(screen.queryByText('splash')).toBeNull();
    // They pressed it themselves: there's nothing to explain.
    expect(signedOut.say).not.toHaveBeenCalled();
    next.unmount();
    render(<AuthGate>page</AuthGate>);
    expect(signedOut.sayStill.mock.calls).toEqual(Array.from({ length: times }, () => ['after']));
  });

  it('a Sign out that lands after the next page has said it didn’t takes that back', async () => {
    const view = open('/settings');
    expect(signedOut.dropStill).not.toHaveBeenCalled();
    is(null);
    view.again();
    expect(signedOut.dropStill).toHaveBeenCalledOnce();
    expect(await loaded()).toBe(1);
  });

  it('a page anyone may read isn’t held for whether a Sign out worked', () => {
    window.sessionStorage.setItem(
      'gli-signing-out',
      JSON.stringify({ person: 'user_a', session: 'user_a' }),
    );
    mocks.clerkLoaded = false;
    open('/privacy');
    expect(screen.getByText('page')).toBeInTheDocument();
  });

  it('Clerk couldn’t be asked: it says so, and loads nothing by itself', async () => {
    const view = open('/settings');
    act(() => {
      startSigningOut('user_a');
      notSignedOut();
    });
    mocks.auth = { isLoaded: false, isSignedIn: false };
    view.again();
    expect(screen.getByTestId('leaving-notSignedOut')).toBeInTheDocument();
    expect(await loaded()).toBe(0);
  });

  it('Clerk won’t have her, though it says she’s there', async () => {
    open('/lakes');
    act(() => refuse());
    expect(screen.queryByText('page')).not.toBeInTheDocument();
    expect(await loaded()).toBe(1);
  });

  it('a moment of Clerk saying nothing, and signing in, load nothing', async () => {
    const view = open('/lakes');
    mocks.auth = { isLoaded: false, isSignedIn: false };
    view.again();
    is('user_a');
    view.again();
    expect(screen.getByText('page')).toBeInTheDocument();
    view.unmount();
    resetAfreshForTests();
    is(null);
    mocks.pathname = '/sign-in';
    const next = render(<AuthGate>page</AuthGate>);
    is('user_b');
    next.rerender(<AuthGate>page</AuthGate>);
    signedInHere('user_b');
    mocks.pathname = '/';
    next.rerender(<AuthGate>page</AuthGate>);
    expect(screen.getByText('page')).toBeInTheDocument();
    expect(await loaded()).toBe(0);
  });
});

describe('a new account from a deep link', () => {
  it('lands on the page after a sign-up by Google or Apple, not on the callback it came back to', () => {
    mocks.pathname = '/report/rep1';
    mocks.href = '/report/rep1#comments';
    render(<AuthGate>page</AuthGate>).unmount();
    expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
    // Back from the provider, signed in as a new account: the gate sends them into the way in from
    // the callback page, which must not be taken for where they were going.
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_new' };
    mocks.profile = null;
    mocks.pathname = '/sso-callback';
    mocks.href = '/sso-callback?from=sign-up';
    const view = render(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/onboarding');
    mocks.pathname = '/onboarding';
    mocks.href = null;
    mocks.profile = { ...PROVISIONED, welcomeStep: 'home' };
    view.rerender(<AuthGate>page</AuthGate>);
    mocks.pathname = '/welcome';
    view.rerender(<AuthGate>page</AuthGate>);
    mocks.profile = PROVISIONED;
    view.rerender(<AuthGate>page</AuthGate>);
    expect(mocks.replace).toHaveBeenLastCalledWith('/report/rep1#comments');
  });

  it('lands on the page after the welcome steps, though the way in took longer than half an hour', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      mocks.pathname = '/report/rep1';
      mocks.href = '/report/rep1?from=email#comments';
      render(<AuthGate>page</AuthGate>).unmount();
      expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
      // Signed up a while later: the page's clock starts again at sign-in.
      vi.setSystemTime(Date.now() + RETURN_PATH_MAX_AGE_MS - 60_000);
      mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_new' };
      mocks.profile = null;
      mocks.pathname = '/sign-up';
      mocks.href = null;
      const view = render(<AuthGate>page</AuthGate>);
      expect(mocks.replace).toHaveBeenLastCalledWith('/onboarding');
      mocks.pathname = '/onboarding';
      mocks.profile = { ...PROVISIONED, welcomeStep: 'home' };
      view.rerender(<AuthGate>page</AuthGate>);
      expect(mocks.replace).toHaveBeenLastCalledWith('/welcome');
      mocks.pathname = '/welcome';
      view.rerender(<AuthGate>page</AuthGate>);
      vi.setSystemTime(Date.now() + 20 * 60_000);
      // Through the welcome steps: on to the page, not the map.
      mocks.profile = PROVISIONED;
      view.rerender(<AuthGate>page</AuthGate>);
      expect(mocks.replace).toHaveBeenLastCalledWith('/report/rep1?from=email#comments');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a signed-out deep link to the console', () => {
  it('comes back to the console page once through; the console turns a skater away itself', () => {
    mocks.pathname = '/admin/inbox';
    mocks.href = '/admin/inbox?lane=reports';
    render(<AuthGate>page</AuthGate>).unmount();
    expect(mocks.replace).toHaveBeenLastCalledWith('/sign-in');
    mocks.auth = { isLoaded: true, isSignedIn: true, userId: 'user_a' };
    mocks.profile = PROVISIONED;
    mocks.pathname = '/sign-in';
    mocks.href = null;
    render(<AuthGate>page</AuthGate>);
    // The gate lets anyone through to it; `ConsoleLayout` sends a skater home, as on a direct visit.
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/inbox?lane=reports');
  });
});

describe('the skater app’s code', () => {
  it('starts downloading as soon as Clerk says signed in, before the profile answers', () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.profile = undefined;
    render(<AuthGate>page</AuthGate>);
    expect(mocks.warmSkater).toHaveBeenCalled();
  });

  it('is never fetched for a signed-out visitor', () => {
    render(<AuthGate>page</AuthGate>);
    expect(mocks.warmSkater).not.toHaveBeenCalled();
  });
});

describe('usesOldShell', () => {
  it.each(['/admin/water', '/admin/water/standing'])('keeps %s in the old shell', (path) => {
    expect(usesOldShell(path)).toBe(true);
  });

  it.each([
    '/admin',
    '/admin/',
    '/',
    '/water/abc',
    '/lakes',
    '/administer',
    '/feed',
    '/latest',
    '/feedback',
    '/u/',
    '/u/skater',
    '/settings',
    '/settings/notifications',
    '/notifications',
    '/about',
    '/post',
    '/report',
    '/report/r1',
    '/hazard/h1',
    '/bounty/b1',
    '/about/team',
  ])('renders %s bare', (path) => {
    expect(usesOldShell(path)).toBe(false);
  });
});
