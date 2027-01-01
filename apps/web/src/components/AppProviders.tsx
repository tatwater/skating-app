import { ClerkProvider } from '@clerk/tanstack-react-start';
import * as Sentry from '@sentry/tanstackstart-react';
import { ConvexReactClient } from 'convex/react';
import { ConvexProviderWithClerk } from 'convex/react-clerk';
import { type ReactNode, useLayoutEffect, useState } from 'react';
import { CLERK_APPEARANCE } from '../lib/clerkAppearance';
import { holdClient, providersWereUp } from '../lib/convexClient';
import { useAuthForConvex } from '../lib/convexSignIn';
import { env } from '../lib/env';
import { FeatureFlagsProvider } from '../lib/featureFlags';
import { AnalyticsBridge } from './Analytics';
import { SessionWatch } from './SessionWatch';
import { ReverificationProvider } from './skater/auth/reverification';
import { CrashScreen } from './skater/CrashScreen';
import { ThemeProvider, useTheme } from './theme-provider';

/**
 * App-wide providers (D26/D2/D7/D34), mirroring the mobile provider stack:
 * theme → Clerk (auth) → Convex-with-Clerk (authed reactive data). Clerk reads its keys
 * server-side via the request middleware (`src/start.ts`), so `<ClerkProvider>` needs no
 * key props. The Convex client is created once per client via `useState` so it's stable across
 * renders and never shared across server requests.
 *
 * The theme sits **outermost** (it used to be innermost) because Clerk's prebuilt components take
 * their palette as a prop rather than reading CSS, so `<ClerkProvider>` has to be able to see the
 * resolved theme. The theme provider depends on neither Clerk nor Convex, so hoisting it is free.
 *
 * The whole tree is wrapped in `Sentry.ErrorBoundary` (D29) — the web analog of mobile's
 * `Sentry.wrap(RootLayout)`: it reports render-time crashes and shows a recoverable fallback
 * instead of a blank page (a passthrough during SSR, where React error boundaries don't run).
 *
 * Analytics (D235, the other half of D29's observability pair) is `AnalyticsBridge`, inside Clerk
 * and Convex because it starts PostHog only on the signed-in person's yes, read from their profile
 * (B07-4). It renders nothing and holds no children, so the app never waits on it.
 */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <Sentry.ErrorBoundary fallback={({ resetError }) => <CrashScreen onRetry={resetError} />}>
      <ThemeProvider>
        <AuthedProviders>{children}</AuthedProviders>
      </ThemeProvider>
    </Sentry.ErrorBoundary>
  );
}

/**
 * Clerk + Convex, under the theme so Clerk's `appearance` can follow it.
 *
 * Setting `appearance` here rather than on each `<SignIn>`/`<SignUp>` means anything Clerk renders
 * later is themed by default instead of arriving unstyled and needing the prop threaded to it. The
 * web draws none of Clerk's own screens today: sign-in is ours, and Clerk's "confirm it's you" is
 * answered by ours too (`ReverificationProvider`, D490).
 */
function AuthedProviders({ children }: { children: ReactNode }) {
  // A new one for a crash's *Try again*: the last one may be stopped, waiting for a sign-in that another
  // wouldn't start again. It goes on by itself, as what's waiting to be sent is in it (`lib/convexClient`).
  const [convex] = useState(() => new ConvexReactClient(env.convexUrl));
  // Before any effect of the page's own, which may be to close every connection there is.
  useLayoutEffect(() => holdClient(convex), [convex]);
  // Until Clerk answers, its provider goes by what the server said as the page loaded. After a crash that's
  // long ago: somebody who has signed in since would read as gone, and the page would start afresh.
  const [clerkStartsOn] = useState(() => (providersWereUp() ? { initialState: undefined } : {}));
  const { resolvedTheme } = useTheme();
  // `resolvedTheme` is undefined until the provider has read the OS scheme on the client. Light is
  // the D34 default, so falling back to it matches what the surrounding page paints on first frame.
  const appearance = CLERK_APPEARANCE[resolvedTheme === 'dark' ? 'dark' : 'light'];

  return (
    <ClerkProvider appearance={appearance} {...clerkStartsOn}>
      {/* Clerk's `useAuth`, made to start Convex afresh for each session (`lib/convexSignIn`). */}
      <ConvexProviderWithClerk client={convex} useAuth={useAuthForConvex}>
        {/* PostHog on a yes only (B07-4), and the flags it no longer serves. */}
        <AnalyticsBridge />
        {/* Signed out from another device: this one asks Clerk at once. */}
        <SessionWatch />
        <FeatureFlagsProvider>
          {/* Clerk's "confirm it's you", in our own dialog (D490): one, for every Settings change. */}
          <ReverificationProvider>{children}</ReverificationProvider>
        </FeatureFlagsProvider>
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}
