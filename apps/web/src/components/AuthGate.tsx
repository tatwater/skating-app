import { useAuth, useClerk } from '@clerk/tanstack-react-start';
import { api } from '@skating/convex/api';
import { isWatchMaker, resolveEntryRoute } from '@skating/core';
import { useRouter, useRouterState } from '@tanstack/react-router';
import { useQuery } from 'convex/react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { authZoneTarget, ENTRY_PATHS, OPEN_PATHS } from '../lib/authZone';
import { type BootZone, bootCookieString, readBootZone, wasSignedInLastLoad } from '../lib/boot';
import { useConvexSignIn } from '../lib/convexSignIn';
import { useEntryStore } from '../lib/entryHold';
import { EntryRouteContext } from '../lib/entryRouteContext';
import { readLikelySignedIn } from '../lib/likelySignedIn';
import { signedInFor } from '../lib/publicPage';
import {
  claimReturnPath,
  forgetReturnPath,
  rememberReturnPath,
  takeReturnPath,
  takeSigningOut,
} from '../lib/returnPath';
import { useSheetOwnerBinding } from '../lib/sheetOwner';
import {
  dropSignedOut,
  dropStillSignedIn,
  leftInAnotherTab,
  saySignedOut,
  sayStillSignedIn,
} from '../lib/signedOutHere';
import { warmSkater } from '../lib/skaterChunks';
import {
  hasLeft,
  startAfresh,
  takeSignedOut,
  takeStillSignedIn,
  useLeaving,
  useSignOutPending,
} from '../lib/startAfresh';
import { useEntryNow } from '../lib/useEntryNow';
import { AppShell } from './AppShell';
import { isConsolePath, usesOldShell } from './admin/shell/consoleNav';
import { SignedOutStage } from './public/stage/SignedOutStage';
import { onStage, stageStateAt } from './public/stage/stageState';
import { Splash } from './Splash';
import { BootScreen } from './skater/BootScreen';
import { LeavingPage, SignOutUnsure } from './skater/LeavingPage';
import { FirstLoadHold, FirstLoadSplash } from './skater/OfflineBoundary';
import { SignInFailedScreen } from './skater/SignInFailedScreen';

/**
 * The *From Google Photos* consent pop-up's landing page. It answers its opener itself and closes,
 * so it renders bare in every auth state: no shell, and no redirect into an auth zone.
 */
const GOOGLE_PHOTOS_CALLBACK = '/google-photos/callback';

/**
 * The pages that render bare in every auth state: the Google Photos callback, and each watch maker's
 * `/<maker>/callback`. A maker's sign-in can come back after the Gli session has ended, and its page
 * says so in a toast on its way to Settings (`WatchCallback`); the gate would send it to sign-in
 * first, and the toast would never show.
 */
function rendersBare(pathname: string): boolean {
  if (pathname === GOOGLE_PHOTOS_CALLBACK) return true;
  const maker = /^\/([^/]+)\/callback$/.exec(pathname)?.[1];
  return maker !== undefined && isWatchMaker(maker);
}

/**
 * Whether the router matched nothing: the root's `notFoundComponent` is about to render, and it
 * brings its own shell (`NotFoundRoute`). Read off the matches' `_notFound` mark — typed on
 * `RouteMatch`, and the only signal the router keeps; `AuthGate.notFound.test.tsx` pins it against
 * the real router so an upgrade that renames it fails there, not in production.
 */
export function isNotFound(state: { matches: ReadonlyArray<{ _notFound?: boolean }> }): boolean {
  return state.matches.some((m) => m._notFound === true);
}

/**
 * The address of the page the router is drawing, off its last match: the signed-out stage goes by
 * this, never by `location`, which moves at the press while the page being left is still on screen.
 * Going by `location`, a skater who pressed a link from the map to a public page would have the map
 * taken down and put back inside the stage for the moment in between.
 */
export function drawnPath(state: {
  matches: ReadonlyArray<{ pathname?: string }>;
  location: { pathname: string };
}): string {
  return state.matches.at(-1)?.pathname ?? state.location.pathname;
}

/**
 * Whether `pathname` still sits in the old `AppShell`: an old admin page still standing. B03's
 * retirement of the old shell is otherwise complete — Latest replaced `/feed` (now only a redirect
 * to `/latest`) and `/post` is only a redirect into `?post=` — and B01's console replaces the admin
 * pages one mode at a time, narrowing this as each lands (`admin/shell/consoleNav.ts`, which holds
 * the list and says what else the same answer decides). Everything else (`/`, `/latest`,
 * `/water/…`, the cards, profile, settings, about, the console's own pages, and a path no route
 * matches) renders bare: the skater layout, the console or the screen brings its own chrome.
 */
export { usesOldShell };

/**
 * The page `owner` was going to (`lib/returnPath`), if it's one a skater through the way in can
 * open: a path the gate would only send home again (an old `/reack` bookmark) is home, never a loop.
 */
function takeAppReturnPath(owner: string | null): string | null {
  const back = takeReturnPath(owner);
  if (back === null) return null;
  const path = back.replace(/[?#].*$/, '');
  return authZoneTarget('app', path) === null && path !== ENTRY_PATHS.terms ? back : null;
}

/** The steps of the way in a signed-in skater can be sent to from a page they asked for. */
const STEP_ROUTES: ReadonlySet<string> = new Set(['account', 'terms', 'questions', 'welcome']);

/**
 * Web counterpart to mobile's `Stack.Protected` gate (D26, D298), driven by the *same* pure
 * `resolveEntryRoute` (shared in `@skating/core`, D7). It resolves where the skater's way in
 * stands from Clerk, the reactive `profiles.current` query, the Ice Watch's opening
 * (`consent.watchAnchor`) and the receipt hold (`lib/entryHold`), then — because the web is
 * path-based — redirects the user into the right zone when they're in the wrong one
 * (`lib/authZone`). In the `app` state only the old admin pages (`usesOldShell`) are wrapped in
 * the old `AppShell`; the skater pages, the console, the 404, the auth pages and the way in render
 * bare. We hold while loading or mid-redirect so we never flash the wrong surface; the hold turns
 * into the offline screen if the socket never opens.
 *
 * **What the hold looks like depends on whether this is a cold start** (`lib/boot.ts`). The first
 * load of a browser session gets the splash (8.10), which is what a cold start is. Every load
 * after it gets `BootScreen` — the shell with the page's skeletons — because the boot cookie
 * already says which zone this session resolved to, so the shape is known before a single query
 * answers. The full-screen hold on *every* document load is the thing being fixed: it wipes the
 * app away and puts it back, which reads as a restart rather than as a page loading. Both holds
 * sit inside `FirstLoadHold`, so either one becomes the offline screen when the socket never opens.
 *
 * **A sign-in Convex refuses** (`signInFailed`, `lib/convexSignIn`) draws its own screen where the
 * page would be, with no redirect and no boot cookie, so *Try again* that works lands on the page the
 * person asked for and the next load holds as before. The callbacks (`rendersBare`) stay bare.
 *
 * **The signed-out pages stand on one stage** (D537, `public/stage`), mounted here around the page so
 * it's kept from one address to the next. `onStage` says which pages those are; every other page is
 * drawn with nothing around it. While the session loads, a likely visitor (by the cookies, the same
 * guess that warms the skater's code) is shown the stage's ground instead of the splash; anyone
 * likely signed in holds exactly as before.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  // Read once, at the first render on each side: the server reads the request's cookie and the
  // browser reads `document.cookie`, so the first client render matches the server's exactly.
  const [booted] = useState<BootZone | null>(readBootZone);
  const [likelyVisitor] = useState(() => !readLikelySignedIn());
  const { isLoaded, isSignedIn, userId, sessionId } = useAuth();
  const owner = isSignedIn ? (userId ?? null) : null;
  // Until then, who's here is what the server read off the request.
  const clerkAnswered = useClerk().loaded;
  const signOutPending = useSignOutPending();
  // Clerk's "signed in" is not Convex's: a session Convex refuses answers every query as nobody.
  const convex = useConvexSignIn();
  const profile = useQuery(api.profiles.current, isSignedIn ? {} : 'skip');
  // The Ice Watch's opening, the season rule's second input (B03 §9.3). Ungated on the server, but
  // only asked once someone is signed in: a signed-out visitor never waits on it.
  const watch = useQuery(api.consent.watchAnchor, isSignedIn ? {} : 'skip');
  const hold = useEntryStore((s) => s.hold);
  // A suspension's end changes the answer with no query changing: the gate wakes for it.
  const now = useEntryNow(profile);
  const route = resolveEntryRoute({
    isLoaded,
    isSignedIn,
    profile,
    // The rule reads only the opening instant; `undefined` is still loading, `null` no season.
    watch: watch === undefined ? undefined : watch === null ? null : { openedAt: watch.openedAt },
    hold,
    convex,
    now,
  });
  // The report sheet is the signed-in author's; a change of account drops it (PR #77 review).
  useSheetOwnerBinding();
  // Signed in: the skater app's code downloads while the gate holds, not after (`lib/skaterChunks`).
  useEffect(() => {
    if (isSignedIn) warmSkater();
  }, [isSignedIn]);

  const router = useRouter();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // The whole address, search and hash too, for the page a signed-out visitor is sent away from.
  const href = useRouterState({ select: (s) => s.location.href });
  // The path the router is still drawing. A navigation moves `location` at once but keeps the old
  // page on screen until the next route has loaded, so for that moment `children` is the page being
  // left. Drawn in the wrong zone, it must not come back: the Account step remounted and set its URL
  // back to `/onboarding`, and that and the push below looped until React gave up ("Maximum update
  // depth exceeded" after *Start the questions*, founder's test account, 2026-12-15). Before the
  // first load it is `location`, so the server render and hydration agree.
  const drawn = useRouterState({
    select: (s) => s.resolvedLocation?.pathname ?? s.location.pathname,
  });
  // A 404 under an old-shell prefix (`/admin/nope`, `/u/a/b`) is still the 404: one shell, its own.
  const notFound = useRouterState({ select: isNotFound });
  const page = useRouterState({ select: drawnPath });
  const onNavigate = useCallback((to: string) => router.history.push(to), [router]);
  const bare = rendersBare(pathname);
  // `/terms` is the Terms step on the way in and the terms to read otherwise. A visit that was the
  // step stays the step's until it leaves `/terms`: once through, the gate sends the skater on as it
  // always did (whether the receipt's button, another tab's acceptance or anything else got them
  // through), and the reading never draws on the step's way out. Set during render, from the route
  // as it settles (React's derived-state pattern), so the same render that turns `app` redirects.
  const [termsStep, setTermsStep] = useState(false);
  const onStep = route === 'terms' || route === 'receipt';
  const offTerms = pathname !== ENTRY_PATHS.terms && drawn !== ENTRY_PATHS.terms;
  if (onStep && !termsStep) setTermsStep(true);
  if (!onStep && offTerms && termsStep) setTermsStep(false);
  const zoneTarget = (path: string): string | null =>
    route === 'app' && path === ENTRY_PATHS.terms && (termsStep || onStep)
      ? '/'
      : authZoneTarget(route, path);
  const target = bare ? null : zoneTarget(pathname);
  // The map of a session that just ended, on its way to sign-in (below): held like any page being
  // left, since signed out its path is the public home page. Over once that path is behind.
  const [leavingMap, setLeavingMap] = useState(false);
  if (leavingMap && (owner !== null || (pathname !== '/' && drawn !== '/'))) setLeavingMap(false);
  // The redirect keys off `location` alone (it never fires twice); the hold also covers the page left.
  const leaving = leavingMap || (!bare && drawn !== pathname && zoneTarget(drawn) !== null);

  // Who was signed in when this load last settled, and whose session ran out here. A session that
  // runs out (it expired, or another tab signed out) keeps the page this tab was on for the person
  // it was, so signing back in lands there and nowhere else (`lib/returnPath`); a *Sign out* pressed
  // here keeps nothing, and a change of hands forgets the page. A sign-in claims the page a visitor
  // was going to. Declared before the redirect below so it runs first in the same commit.
  //
  // A session nobody in this browser ended (another device signed it out, Clerk removed it, it ran
  // out) is said, once, over sign-in (`lib/signedOutHere`): as it ends under this tab, or on the
  // first load after it ended with no tab looking. The home page is public, so the gate would leave
  // a map that turned into it where it is; it goes to sign-in as every other page does. A page anyone
  // may read stays, with the toast. A callback page (`bare`) has its own words for it.
  const session = useRef<{
    owner: string | null;
    sessionId: string | null;
    settled: boolean;
    everSignedIn: boolean;
    endedFor: string | null;
  }>({ owner: null, sessionId: null, settled: false, everSignedIn: false, endedFor: null });
  const signedOut = useRef(false);
  useEffect(() => {
    if (!isLoaded) return;
    // Said by the page before this one, as it went.
    if (takeSignedOut() && owner === null) saySignedOut();
    if (clerkAnswered && takeStillSignedIn(owner, sessionId)) sayStillSignedIn('after');
    const was = session.current.owner;
    // The server's word for who's here comes before Clerk's own, and can be a moment old.
    if (was !== null && was !== owner) dropStillSignedIn();
    let { endedFor } = session.current;
    let ranOut = !session.current.settled && !isSignedIn && wasSignedInLastLoad(booted);
    if (was !== null && owner === null) {
      // Pressed here, or on the page before this one.
      endedFor = takeSigningOut() || signOutPending ? null : was;
      if (endedFor === null) forgetReturnPath();
      ranOut = endedFor !== null && !leftInAnotherTab(session.current.sessionId);
    } else if (was !== owner && owner !== null) {
      if (was !== null) forgetReturnPath();
      endedFor = null;
      claimReturnPath(owner);
    }
    session.current = {
      owner,
      sessionId: owner === null ? null : (sessionId ?? null),
      settled: true,
      everSignedIn: session.current.everSignedIn || owner !== null,
      endedFor,
    };
    if (owner !== null) dropSignedOut();
    if (!ranOut || bare) return;
    saySignedOut();
    signedOut.current = true;
    if (pathname !== '/') return;
    setLeavingMap(true);
    router.history.replace('/sign-in');
  }, [
    isLoaded,
    isSignedIn,
    clerkAnswered,
    signOutPending,
    owner,
    sessionId,
    booted,
    bare,
    pathname,
    router,
  ]);

  // The page a visitor comes back to, taken once per trip home: a second run of the same effect
  // (React's development double-run) must send them to the same place, not to the map.
  const returning = useRef<string | null>(null);
  useEffect(() => {
    if (!target || target === pathname) {
      returning.current = null;
      return;
    }
    // Someone sent away from the page they asked for (a report a group email linked) comes back to
    // it once through, rather than to the map (`lib/returnPath`): a signed-out visitor sent to sign
    // in, for whoever signs in; a skater sent to a step of the way in, for them alone; someone whose
    // session ran out, for them alone, with no clock. Never the page someone was on when they
    // signed out here: they were leaving.
    const { everSignedIn, endedFor } = session.current;
    if (route === 'auth' && endedFor !== null) {
      rememberReturnPath(href || pathname, endedFor, Date.now(), true);
    } else if (route === 'auth' && !everSignedIn) {
      rememberReturnPath(href || pathname);
    }
    if (STEP_ROUTES.has(route)) rememberReturnPath(href || pathname, owner);
    let to = target;
    if (route === 'app' && target === '/') {
      returning.current ??= takeAppReturnPath(owner) ?? '/';
      to = returning.current;
    }
    // Replaced, never pushed: a page someone was only sent away from isn't a step they took, and
    // pushed, Back returned to it and it sent them away again, with no way past. Off the history
    // itself because it takes a plain path, sidestepping typed-route friction for a computed target.
    router.history.replace(to);
  }, [target, pathname, href, route, router, owner]);

  // A sign-in that finishes with a full page load (Clerk's cookie refresh in Safari lands on `/`
  // by `window.location`) never passes the redirect above; the page they were going to is taken
  // here instead, the first time this load settles in the app at home.
  const arrived = useRef(false);
  useEffect(() => {
    if (route !== 'app' || arrived.current) return;
    arrived.current = true;
    if (target !== null || pathname !== '/') return;
    const back = takeAppReturnPath(owner);
    if (back) router.history.replace(back);
  }, [route, target, pathname, router, owner]);

  // Remember the zone this session settled in, for the *next* document load's hold. Written on
  // every settled answer, not only the first, so signing out doesn't leave a cookie that would
  // draw the skater shell at a signed-out visitor.
  useEffect(() => {
    // A refused sign-in settles nothing: the next load should hold as this session last settled.
    if (route === 'loading' || route === 'signInFailed') return;
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from Firefox, and this cookie must be readable by the server on the next request
    document.cookie = bootCookieString(route);
  }, [route]);

  // Whoever was here has left: with the address settled by the effects above, the page starts afresh.
  const why = useLeaving();
  const left = isLoaded && hasLeft(owner);
  const gone = why ?? (left ? 'left' : null);
  useEffect(() => {
    if (left) startAfresh({ signedOut: signedOut.current });
  }, [left]);

  // Only the skater shell has a boot shape: see the hold below.
  const shape =
    booted === 'app' && !isConsolePath(pathname) ? <BootScreen pathname={pathname} /> : null;
  // Before anything else, the open pages too: nothing here is anybody's any more.
  if (gone !== null) return <LeavingPage why={gone}>{shape ?? <Splash />}</LeavingPage>;

  if (bare) return <EntryRouteContext value={route}>{children}</EntryRouteContext>;
  // They pressed *Sign out* and it isn't known whether it worked: neither home would be true yet.
  if (signOutPending && !clerkAnswered && !OPEN_PATHS.has(pathname)) return <SignOutUnsure />;
  // The signed-out stage around a page of its own. One shape every time (the ground, a page while
  // the session loads, the page after), so React keeps the stage between them.
  const onTheStage = (drawnPage: ReactNode, cover?: ReactNode) => (
    <EntryRouteContext value={route}>
      <SignedOutStage
        path={page}
        signedIn={signedInFor(route)}
        onNavigate={onNavigate}
        cover={cover}
      >
        {drawnPage}
      </SignedOutStage>
    </EntryRouteContext>
  );
  // A likely visitor while the session loads: the stage, by the page being drawn and not the one
  // they've pressed for. An open page keeps its words until the next is ready; any other is the
  // ground their page is about to stand on. Not once Clerk says they're signed in (a sign-in just
  // finished on this very page), and the offline screen still takes over when the socket never opens.
  if (route === 'loading' && !isSignedIn && !leaving && likelyVisitor && stageStateAt(page)) {
    return onStage(route, page)
      ? onTheStage(children)
      : onTheStage(undefined, <FirstLoadHold>{null}</FirstLoadHold>);
  }
  // The open pages (the privacy notice, support, deleting an account) read the same for anyone, so
  // nothing about the session draws over them: not the hold while it loads (the server renders them
  // whole, and only their header's way in arrives once Clerk has answered), and not a refused
  // sign-in's screen, whose stuck skater is exactly who needs Support and how to leave.
  if ((route === 'loading' || route === 'signInFailed') && !leaving && OPEN_PATHS.has(pathname)) {
    if (onStage(route, page)) return onTheStage(children);
    return <EntryRouteContext value={route}>{children}</EntryRouteContext>;
  }
  if (route === 'loading' || target || leaving) {
    // Only the skater shell has a boot shape; the console — old pages and new — keeps its own hold
    // (each admin shell's gate), so every `/admin` path gets the splash here, not skater skeletons.
    //
    // Either hold escalates to the first-load offline screen (8.12) when the socket never opens:
    // the profile query is what `loading` is waiting for, so without it a returning load with no
    // network holds on skeletons forever, with nothing said and nothing to retry.
    return shape ? <FirstLoadHold>{shape}</FirstLoadHold> : <FirstLoadSplash />;
  }
  // At the URL asked for: no redirect, so a retry that works lands on the page the person wanted.
  if (route === 'signInFailed') return <SignInFailedScreen />;
  if (!notFound && onStage(route, page)) return onTheStage(children);
  return (
    <EntryRouteContext value={route}>
      {route === 'app' && usesOldShell(pathname) && !notFound ? (
        <AppShell>{children}</AppShell>
      ) : (
        children
      )}
    </EntryRouteContext>
  );
}
