import { useAuth } from '@clerk/tanstack-react-start';
import { api } from '@skating/convex/api';
import { useConvexAuth, useQuery } from 'convex/react';
import { useEffect } from 'react';
import {
  analyticsConfigured,
  analyticsDecision,
  analyticsStartedFor,
  noteAnalyticsAccount,
  startAnalytics,
  stopAnalytics,
} from '../lib/analyticsClient';

/**
 * **Product analytics, on a yes only** (D235, B07-4). Renders nothing: it reads who is signed
 * in (Clerk), whether Convex holds their session, and their answer on the profile, and starts or
 * stops PostHog to match (`lib/analyticsClient.ts`, which owns the SDK and the rule).
 *
 * The answer lives in Convex, so it follows the person to every browser and every tab: a no in
 * Settings on the phone stops the laptop's tab the moment the profile query updates.
 *
 * **What PostHog is told: the Clerk user id and nothing else.** No email, no display name, no person
 * properties (the founder's call, D235): this is a location app, and `/admin` already resolves an
 * id to a person, so nothing wants a name in PostHog — and nothing there outlives a deletion but
 * what `analyticsErasure` asks PostHog to delete.
 *
 * **Unconfigured means absent, not broken.** With no PostHog key in the build the bridge does
 * nothing at all, and every capture is a no-op.
 *
 * Mounted once in `AppProviders`, inside Clerk and Convex.
 */
export function AnalyticsBridge() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const { isLoading, isAuthenticated } = useConvexAuth();
  const convexReady = !isLoading && isAuthenticated;
  const profile = useQuery(
    api.profiles.current,
    analyticsConfigured() && isSignedIn && convexReady ? {} : 'skip',
  );
  const decision = analyticsDecision({
    configured: analyticsConfigured(),
    authLoaded: isLoaded,
    signedIn: Boolean(isSignedIn),
    userId,
    convexReady,
    profile,
    startedFor: analyticsStartedFor(),
  });
  const on = decision.kind === 'on' ? decision.userId : null;
  const account = isLoaded && isSignedIn ? (userId ?? null) : null;

  // Before any start: a no or a yes asked for on this page is this account's (lib/analyticsClient).
  useEffect(() => {
    noteAnalyticsAccount(account);
  }, [account]);

  useEffect(() => {
    if (on !== null) void startAnalytics(on);
    else if (decision.kind === 'off') stopAnalytics();
  }, [decision.kind, on]);

  return null;
}
