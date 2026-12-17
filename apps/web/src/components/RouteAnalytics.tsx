import { useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useAnalyticsClient } from '../lib/analyticsClient';
import { setRouteIdResolver, surfaceForRouteId } from '../lib/posthogOptions';

/**
 * Routes into analytics (D240), two ways:
 *
 * 1. **Registers `route_id` and `surface` as super-properties** on every navigation's
 *    `onResolved`, so the typed events and autocaptured clicks say which page and which surface
 *    (§1.0: a moderator living in the console must not sit in a skater funnel) without any event
 *    naming a URL.
 * 2. **Installs the URL → routeId resolver** `before_send` uses to stamp `$pageview`s: the SDK's
 *    history hook fires on `pushState`, before resolution, so pageviews can't trust the
 *    super-property — they'd carry the previous route (`lib/posthogOptions.ts`).
 *
 * Renders nothing, and does nothing while there is no live client — before a yes, after a no
 * (`lib/analyticsClient.ts`). Mounted once in the root document, inside the router.
 */
export function RouteAnalytics() {
  const posthog = useAnalyticsClient();
  const router = useRouter();

  // The resolver first, and whether or not anyone is counted: it is only a function in memory, and
  // installing it before the client appears is what stamps the first pageview a yes captures.
  useEffect(() => {
    setRouteIdResolver((url) => {
      try {
        const pathname = new URL(url, window.location.origin).pathname;
        const matches = router.matchRoutes(pathname, {});
        const routeId = matches[matches.length - 1]?.routeId;
        return typeof routeId === 'string' ? routeId : null;
      } catch {
        return null;
      }
    });
    return () => setRouteIdResolver(null);
  }, [router]);

  useEffect(() => {
    if (posthog === null) return;
    const register = () => {
      const matches = router.state.matches;
      const routeId = matches[matches.length - 1]?.routeId;
      if (typeof routeId !== 'string') return;
      posthog.register({ route_id: routeId, surface: surfaceForRouteId(routeId) });
    };
    register();
    return router.subscribe('onResolved', register);
  }, [posthog, router]);

  return null;
}
