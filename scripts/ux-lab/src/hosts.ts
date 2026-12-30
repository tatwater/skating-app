/**
 * The hosts the web app would tell about a session: Sentry (errors and traces), PostHog (product
 * events) and Clerk's own usage telemetry. A lab browser resolves none of them, which leaves
 * Chromium's cache and timing alone where a request interceptor would switch the cache off. The
 * others are not used by the app today; they are here so that adding one can't quietly leak.
 */
export const TOLD_HOSTS = [
  'sentry.io',
  'posthog.com',
  'clerk-telemetry.com',
  'cloudflareinsights.com',
  'vercel-insights.com',
  'vercel-scripts.com',
  'google-analytics.com',
  'googletagmanager.com',
] as const;

/**
 * Where the app would send a person to sign in to something else, or to pick from it: Google Photos
 * (`googlePhotosPicker.ts` in `packages/core`), *Continue with* Google and Apple (`socialProviders.tsx`)
 * and the watch makers' connections (`strava.ts` and `garmin/` in `packages/convex`). The fence closes a
 * page that goes to any of them (`fence.ts`); that they don't resolve holds even if it is late. A
 * picture the app shows from Google (`googleusercontent.com`) is not a sign-in and still loads.
 */
export const SIGN_IN_HOSTS = [
  'accounts.google.com',
  'photos.google.com',
  'photospicker.googleapis.com',
  'appleid.apple.com',
  'strava.com',
  'garmin.com',
] as const;

export const BLOCKED_HOSTS: readonly string[] = [...TOLD_HOSTS, ...SIGN_IN_HOSTS];

export const resolverRules = (): string =>
  BLOCKED_HOSTS.flatMap((h) => [`MAP ${h} ~NOTFOUND`, `MAP *.${h} ~NOTFOUND`]).join(',');

export function isBlocked(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return BLOCKED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}
