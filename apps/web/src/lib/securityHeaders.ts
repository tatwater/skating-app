/**
 * **The website's security headers** (B07 §7.1).
 *
 * The fixed ones ({@link SECURITY_HEADERS}) go on every response, page and file alike, as Nitro
 * route rules (`vite.config.ts`): Nitro's Vercel preset writes them into the routes of
 * `.vercel/output/config.json` (checked on a `VERCEL_ENV=preview` build), so they don't depend on
 * Vercel also honoring `vercel.json` for a prebuilt output. `Strict-Transport-Security` is
 * not among them because Vercel already sends it on every response
 * (`max-age=63072000; includeSubDomains; preload`, read off dev on 2026-12-17).
 *
 * The Content-Security-Policy is **report-only** ({@link contentSecurityPolicy}): it blocks
 * nothing, and a browser says in its console what it would have blocked. Its hosts depend on the
 * deployment (dev's Clerk, Convex and buckets are not production's), so the server builds it per
 * deployment from the same values the app itself is configured with, and `start.ts` sends it on
 * each page. It becomes enforcing only once a dev pass shows no reports. One report is expected
 * and harmless: zod compiles its validators with `new Function` where a page allows it, and where
 * an enforcing policy doesn't, its probe fails and it validates without compiling.
 */

import { convexSiteOf } from './convexSite';
import { isProductionTier, type ShownTier } from './deploymentTier';

// Kept in a module of its own, with no imports, because `vite.config.ts` loads it (see there).
export { SECURITY_HEADERS } from './fixedSecurityHeaders';

/**
 * Where the basemap comes from when no archive of our own is configured: the Protomaps build the
 * map falls back to (`waterMap.DEMO_PMTILES_URL`; a test holds the two together). Named here, not
 * imported, so the server's headers don't pull the map's style code into the server bundle.
 */
export const DEMO_BASEMAP_ORIGIN = 'https://build.protomaps.com';

/**
 * Where the map's label fonts come from on every deployment (`mapFonts.GLYPHS_URL`; a test holds
 * the two together). Named on its own rather than found among the archives: dev's archives are on
 * the bucket's `r2.dev` address, so the archive list alone would leave this host out of dev's policy.
 */
export const GLYPHS_ORIGIN = 'https://tiles.gliapp.co';

/** What the policy is built from: the deployment's own configuration, as the app reads it. */
export interface PolicyHosts {
  /** Clerk's publishable key; its Frontend API host is encoded inside it. */
  clerkPublishableKey: string | undefined;
  convexUrl: string;
  sentryDsn: string;
  posthogHost: string;
  /**
   * Every map archive the app reads: basemap, world, bathymetry, imagery, summer aerial. The first
   * is the basemap; blank, the map falls back to {@link DEMO_BASEMAP_ORIGIN}.
   */
  tileUrls: readonly string[];
}

/**
 * The Clerk Frontend API host a publishable key names: `pk_test_` or `pk_live_`, then the host
 * base64-encoded with a trailing `$`. `null` for anything that isn't one.
 */
export function clerkFrontendApiHost(publishableKey: string | undefined): string | null {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey ?? '')?.[1];
  if (!encoded) return null;
  try {
    const decoded = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    const host = decoded.endsWith('$') ? decoded.slice(0, -1) : decoded;
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? host : null;
  } catch {
    return null;
  }
}

/** `https://host` of a URL, or `null` when it isn't an http(s) one. */
function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** PostHog serves its lazily loaded scripts from an `-assets` twin of its ingestion host. */
function posthogAssets(host: string): string | null {
  const origin = originOf(host);
  if (!origin) return null;
  const url = new URL(origin);
  const [first, ...rest] = url.hostname.split('.');
  return rest.length > 1 && first !== undefined
    ? `${url.protocol}//${first}-assets.${rest.join('.')}`
    : null;
}

const present = (values: ReadonlyArray<string | null>): string[] => [
  ...new Set(values.filter((v): v is string => v !== null && v !== '')),
];

/**
 * The report-only policy for one deployment. Clerk's part is the one B07 §7.1 lists for its sign-up
 * challenge; the rest is what the app reaches: Convex (queries over a socket, uploads, photos),
 * Sentry and PostHog, the map's archives and its fonts, and the browser-made workers and pictures
 * (`blob:`) the map and the photo pipeline use.
 */
export function contentSecurityPolicy(hosts: PolicyHosts): string {
  const clerk = clerkFrontendApiHost(hosts.clerkPublishableKey);
  const clerkOrigin = clerk ? `https://${clerk}` : null;
  const convex = originOf(hosts.convexUrl);
  const convexSocket = convex ? convex.replace(/^http/, 'ws') : null;
  // The deployment's HTTP routes: the console's emailed images, the email image proxy.
  const convexSite = convexSiteOf(hosts.convexUrl);
  const sentry = originOf(hosts.sentryDsn);
  const posthog = originOf(hosts.posthogHost);
  const tiles = hosts.tileUrls.map(originOf);
  if (!hosts.tileUrls[0]) tiles.push(DEMO_BASEMAP_ORIGIN);

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': present([
      "'self'",
      // The server's render inlines the router's hydration data and the theme's before-paint script.
      "'unsafe-inline'",
      // The HEIC decoder compiles WebAssembly in the browser.
      "'wasm-unsafe-eval'",
      clerkOrigin,
      'https://challenges.cloudflare.com',
      'https://*.protect.clerk.com',
      posthogAssets(hosts.posthogHost),
    ]),
    'connect-src': present([
      "'self'",
      convex,
      convexSocket,
      convexSite,
      clerkOrigin,
      'https://*.protect.clerk.com:*',
      // Clerk's development instances report usage.
      'https://clerk-telemetry.com',
      sentry,
      posthog,
      posthogAssets(hosts.posthogHost),
      ...tiles,
      // The map's label fonts, on our own storage.
      GLYPHS_ORIGIN,
      // The basemap's sprites (`@protomaps/basemaps`), still Protomaps' own.
      'https://protomaps.github.io',
    ]),
    'img-src': present([
      "'self'",
      'data:',
      'blob:',
      'https://img.clerk.com',
      convex,
      convexSite,
      ...tiles,
    ]),
    'style-src': ["'self'", "'unsafe-inline'"],
    'font-src': ["'self'", 'data:'],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': [
      'https://challenges.cloudflare.com',
      'https://*.protect.clerk.com',
      // A lake cam's live video, once somebody presses play (`CamPlayer`): the no-cookie player only.
      'https://www.youtube-nocookie.com',
    ],
    'frame-ancestors': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
  };
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}

/**
 * The headers each page's response carries for this deployment (`start.ts`): `noindex` on
 * anything that isn't production — an unknown tier included — and the report-only policy.
 */
export function pageResponseHeaders(tier: ShownTier, hosts: PolicyHosts): Record<string, string> {
  return {
    ...(isProductionTier(tier) ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
    'Content-Security-Policy-Report-Only': contentSecurityPolicy(hosts),
  };
}
