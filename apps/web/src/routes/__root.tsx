import * as Sentry from '@sentry/tanstackstart-react';
import {
  createRootRoute,
  type ErrorComponentProps,
  HeadContent,
  Scripts,
} from '@tanstack/react-router';
import { type ReactNode, useEffect } from 'react';
import { AppProviders } from '../components/AppProviders';
import { AppToaster } from '../components/AppToaster';
import { AuthGate } from '../components/AuthGate';
import { BackClosesOverlays } from '../components/BackClosesOverlays';
import { DevBanner } from '../components/DevBanner';
import { PAGE_HEAD } from '../components/public/publicWords';
import { landPreloads } from '../components/public/stage/stageLand';
import { RouteAnalytics } from '../components/RouteAnalytics';
import { RoutePrefetch } from '../components/RoutePrefetch';
import { CrashScreen } from '../components/skater/CrashScreen';
import { NotFoundRoute } from '../components/skater/SkaterShell';
import { isProductionTier } from '../lib/deploymentTier';
import { isConfigured } from '../lib/env';
import '../lib/fontawesome';
import { FONT_PRELOADS } from '../lib/fontPreloads';
import { readLikelySignedIn } from '../lib/likelySignedIn';
import { pageMeta, type SiteFacts, siteIcons, siteMeta } from '../lib/pageHead';
import { loadSiteFacts } from '../lib/siteFacts';
// Starts the skater app's code downloading at once when this browser is probably signed in.
import '../lib/skaterChunks';
import appCss from '../styles/app.css?url';

/** Before the loader has answered (it always has, on a page the server rendered): marked as dev. */
const UNKNOWN_SITE: SiteFacts = { tier: 'unknown', origin: '' };

/**
 * Root document + providers. `shellComponent` owns the full HTML shell; the providers and
 * the `AuthGate` (D26/D45) wrap the routed content (`children`). `suppressHydrationWarning`
 * on <html> is required because the theme init script sets `data-mode` and the theme class
 * before hydration (D34/D241).
 *
 * The loader asks the server which deployment this is (`lib/siteFacts`, D465), once: the server
 * render carries the answer, and `staleTime` keeps a navigation from asking again. Anything but
 * production wears the dev marking — the banner over every page, the `[Dev]` title and amber icon,
 * and `noindex` (here, and as a header from `start.ts`).
 */
export const Route = createRootRoute({
  loader: () => loadSiteFacts(),
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ loaderData, matches }) => {
    const facts = loaderData ?? UNKNOWN_SITE;
    return {
      meta: [
        { charSet: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        ...pageMeta(PAGE_HEAD.home, facts),
        ...siteMeta(facts),
      ],
      links: [
        ...siteIcons(facts.tier),
        ...FONT_PRELOADS,
        // The signed-out stage's picture, on its pages only.
        ...landPreloads(matches.at(-1)?.pathname ?? '', readLikelySignedIn()),
        { rel: 'stylesheet', href: appCss },
      ],
    };
  },
  shellComponent: RootDocument,
  notFoundComponent: NotFoundRoute,
  errorComponent: RootCrash,
});

/**
 * The router's own error boundary catches a route's throw before `Sentry.ErrorBoundary` can, so it
 * reports here — once per mount, and only when Sentry has a DSN — and shows the same crash screen.
 */
function RootCrash({ error, reset }: ErrorComponentProps) {
  useEffect(() => {
    if (isConfigured.sentry) Sentry.captureException(error);
  }, [error]);
  return <CrashScreen onRetry={reset} />;
}

function RootDocument({ children }: { children: ReactNode }) {
  const facts = Route.useLoaderData() ?? UNKNOWN_SITE;
  const dev = !isProductionTier(facts.tier);
  return (
    <html lang="en" suppressHydrationWarning {...(dev ? { 'data-dev-banner': '' } : {})}>
      <head>
        <HeadContent />
      </head>
      <body>
        {dev && <DevBanner />}
        {/* Around everything that opens over a page, Clerk's "confirm it's you" included. */}
        <BackClosesOverlays>
          <AppProviders>
            <RouteAnalytics />
            <RoutePrefetch />
            {/* The app's one dock: an answer reaches the viewer on any page, console or skater. Before
                the gate, since a toast queued before the dock listens is lost, and effects run in this
                order: the gate can have one to say in its first (`lib/signedOutHere`). It's drawn in a
                portal, so its place here is no place on the page. */}
            <AppToaster />
            <AuthGate>{children}</AuthGate>
          </AppProviders>
        </BackClosesOverlays>
        <Scripts />
      </body>
    </html>
  );
}
