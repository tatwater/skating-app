/**
 * The hosts the web app would tell about a session: Sentry (errors and traces), PostHog (product
 * events) and Clerk's own usage telemetry. A lab browser resolves none of them, which leaves
 * Chromium's cache and timing alone where a request interceptor would switch the cache off. The
 * others are not used by the app today; they are here so that adding one can't quietly leak.
 */
export const BLOCKED_HOSTS = [
  'sentry.io',
  'posthog.com',
  'clerk-telemetry.com',
  'cloudflareinsights.com',
  'vercel-insights.com',
  'vercel-scripts.com',
  'google-analytics.com',
  'googletagmanager.com',
] as const;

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
