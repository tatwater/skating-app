import { lazyRouteComponent } from '@tanstack/react-router';

import { readBootZoneFromCookie } from './boot';

/**
 * **The skater app's code, loaded only for someone signed in** (B07 §7.1). `/` is the map for a
 * skater and the public home page for a visitor, under one route; the router loads a matched
 * route's code before it knows who's asking, so the skater layout and Explore are loaded here, on
 * demand, instead of as the routes' own components. A visitor never downloads them.
 *
 * `lazyRouteComponent`, not `React.lazy`: once its code has arrived it renders at once, with no
 * Suspense round, so a page warmed in time draws exactly as a route's own component would.
 *
 * **Warmed early.** The gate holds every page until Clerk and the profile have answered; the
 * skater code is fetched meanwhile, not after. At startup when the cookies say this browser is
 * probably signed in (the boot cookie's last zone, or Clerk's own `__client_uat`), and in any case
 * the moment Clerk says so (`AuthGate`). A wrong guess costs one download; a visitor with neither
 * cookie gets nothing.
 */
export const SkaterLayout = lazyRouteComponent(
  () => import('../components/skater/SkaterLayout'),
  'SkaterLayout',
);

export const ExplorePage = lazyRouteComponent(
  () => import('../components/skater/lake/ExplorePage'),
  'ExplorePage',
);

/** Starts loading the skater layout and Explore; harmless to call again. */
export function warmSkater(): void {
  // `preload` is dropped once loaded; a failed load is the render's to report.
  void SkaterLayout.preload?.()?.catch(() => {});
  void ExplorePage.preload?.()?.catch(() => {});
}

/**
 * Whether this browser is probably signed in, from the cookies alone: the boot cookie's last zone
 * (anything but `auth`), or Clerk's `__client_uat`, a sign-in time that is `0` when signed out.
 */
export function likelySignedIn(cookies: string): boolean {
  const zone = readBootZoneFromCookie(cookies);
  if (zone !== null) return zone !== 'auth';
  const uat = cookies.match(/(?:^|;\s*)__client_uat=(\d+)/)?.[1];
  return uat !== undefined && Number(uat) > 0;
}

if (typeof document !== 'undefined' && likelySignedIn(document.cookie)) warmSkater();
